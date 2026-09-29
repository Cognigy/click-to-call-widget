import { CallActionType } from "./types";
import type { CallState, CallAction } from "./types";
import type { TranscriptMessage } from "./components/TranscriptDisplay";
import { COGNIGY_WEBRTC_OPTIONS } from "./constants/constants";

/** One `_transcription_v2` bubble snapshot: `text` is the whole bubble so far. */
export interface TranscriptUpdate {
	id: string;
	originator: "bot" | "user";
	text: string;
	final: boolean;
}

/** Validates a `_transcription_v2` payload off the wire; anything malformed is dropped. */
export function toTranscriptUpdate(raw: unknown): TranscriptUpdate | null {
	if (typeof raw !== "object" || raw === null) return null;
	const { id, originator, text, final } = raw as Record<string, unknown>;
	if (typeof id !== "string" || !id || typeof text !== "string") return null;
	if (originator !== "bot" && originator !== "user") return null;
	return { id, originator, text, final: final === true };
}

/**
 * Upserts a snapshot into the bubble list: a known id keeps its place and first timestamp and takes the new
 * text; an unknown id is appended. `final` only settles the style: a later snapshot with the same id (the
 * gateway merges an utterance continued after a short pause) updates the bubble again.
 */
export function upsertTranscriptMessage(prev: TranscriptMessage[], update: TranscriptUpdate, now: number): TranscriptMessage[] {
	const index = prev.findIndex((m) => m.id === update.id);
	if (index === -1) {
		if (!update.text.trim()) return prev; // an empty bubble would count toward "last 3" and hide the waiting state
		return [...prev, { id: update.id, text: update.text, originator: update.originator, timestamp: now, interim: !update.final }];
	}
	const current = prev[index];
	if (!update.text.trim()) return prev; // never blank out a bubble that already has text
	if (current.text === update.text && current.interim === !update.final) return prev;
	const next = prev.slice();
	next[index] = { ...current, text: update.text, interim: !update.final };
	return next;
}

/** An interim bubble that gets no update for this long is shown as settled: the gateway has nothing more to say for it. */
export const STALE_INTERIM_MS = 5000;

/**
 * Settles every interim bubble whose own last update is at least `staleMs` old. A bubble can stay interim for good
 * when its final never arrives (the endpoint connection dropped mid-call); a later snapshot with the same id still
 * updates it again. `lastUpdate` maps a bubble id to when its text last changed: unrelated activity in other bubbles
 * never postpones it.
 */
export function settleStaleInterimMessages(
	prev: TranscriptMessage[],
	lastUpdate: ReadonlyMap<string, number>,
	now: number,
	staleMs: number = STALE_INTERIM_MS
): TranscriptMessage[] {
	const isStale = (m: TranscriptMessage) => m.interim && now - (lastUpdate.get(m.id) ?? 0) >= staleMs;
	if (!prev.some(isStale)) return prev;
	return prev.map((m) => (isStale(m) ? { ...m, interim: false } : m));
}

/**
 * Tracks when each interim bubble's text last changed (`seen`: id -> the text and time we saw) and returns the
 * time at which the next one goes stale, or null when no bubble is interim. Mutates `seen`.
 */
export function nextStaleAt(
	messages: TranscriptMessage[],
	seen: Map<string, { text: string; at: number }>,
	now: number,
	staleMs: number = STALE_INTERIM_MS
): number | null {
	let next: number | null = null;
	for (const m of messages) {
		const known = seen.get(m.id);
		if (!known || known.text !== m.text) seen.set(m.id, { text: m.text, at: now });
		if (!m.interim) continue;
		const due = (seen.get(m.id)?.at ?? now) + staleMs;
		next = next === null ? due : Math.min(next, due);
	}
	return next;
}

/** Appends v1 transcript lines, dropping a repeat of the same line within one second. Only v1 lines count as a repeat: v2 bubbles carry a boolean `interim`, v1 lines omit it. */
export function appendLegacyTranscriptMessages(prev: TranscriptMessage[], incoming: TranscriptMessage[]): TranscriptMessage[] {
	const deduped = incoming.filter(
		(newMsg) =>
			!prev.some(
				(existing) =>
					existing.interim === undefined &&
					existing.text === newMsg.text &&
					existing.originator === newMsg.originator &&
					Math.abs(existing.timestamp - newMsg.timestamp) < 1000
			)
	);
	return deduped.length > 0 ? [...prev, ...deduped] : prev;
}

export const getLocalStore = (key: string) => {
	const item = localStorage.getItem(key);
	return item ? JSON.parse(item) : null;
};

export const setLocalStore = (key: string, value: unknown) => {
	if(!value) return
	return localStorage.setItem(key, JSON.stringify(value));
};

export const webrtcConfig = {
	expiryTime: 1000 * 60 * 5, // 5 minutes
	setConfig: (config: Record<string, string>) => {
		const configWithTimestamp = {
			...config,
			timestamp: Date.now(),
		};
		window.localStorage.setItem(
			"__COGNIGY_WEBRTC_CONFIG",
			JSON.stringify(configWithTimestamp)
		);
	},
	getConfig: () => {
		const config = window.localStorage.getItem("__COGNIGY_WEBRTC_CONFIG");
		if (config) {
			const configObject = JSON.parse(config);
			if (Date.now() - configObject?.timestamp < webrtcConfig.expiryTime) {
				return configObject;
			}
		}
		return null;
	},
};

export function randomId(prefix?: string): string {
	const chars =
		"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
	let result = "";
	for (let i = 0; i < 8; i++) {
		result += chars.charAt(Math.floor(Math.random() * chars.length));
	}
	if (prefix) {
		return `${prefix}-${result}`;
	}
	return result;
}

// Explicit ids are used as-is; generated ones persist so the caller ID survives reloads.
export function resolveUserId(
	explicitUserId: string | undefined,
	endpointName: string
): string {
	if (explicitUserId) return explicitUserId;

	const existingUserOptions = getLocalStore(COGNIGY_WEBRTC_OPTIONS) || {};
	if (existingUserOptions.userId) return existingUserOptions.userId;

	const safeName =
		(endpointName || "").replace(/[^a-zA-Z0-9-]/g, "").toLowerCase() ||
		"endpoint";
	const userId = `webrtc-${safeName}-${randomId()}`;
	setLocalStore(COGNIGY_WEBRTC_OPTIONS, { ...existingUserOptions, userId });
	return userId;
}

export const shouldEnableEndCall = (status: string) =>
	["ringing", "answered", "failed"].includes(status);

export const initialCallState: CallState = {
	isCalling: false,
	isCallAnswered: false,
	isMuted: false,
	sessionStatus: undefined,
	transcriptMessages: [],
	remoteStream: null,
	localStream: null,
};

export function callReducer(state: CallState, action: CallAction): CallState {
	switch (action.type) {
		case CallActionType.START_CALL:
			return { ...state, isCalling: true };
		case CallActionType.CALL_ANSWERED:
			return { ...state, isCallAnswered: true };
		case CallActionType.END_CALL:
			return initialCallState;
		case CallActionType.SET_MUTED:
			return state.isMuted === action.muted ? state : { ...state, isMuted: action.muted };
		case CallActionType.SET_SESSION_STATUS:
			return state.sessionStatus === action.status ? state : { ...state, sessionStatus: action.status };
		case CallActionType.SET_REMOTE_STREAM:
			return { ...state, remoteStream: action.stream };
		case CallActionType.SET_LOCAL_STREAM:
			return { ...state, localStream: action.stream };
		case CallActionType.SET_STREAMS:
			return { ...state, remoteStream: action.remote, localStream: action.local };
		case CallActionType.SET_TRANSCRIPT_MESSAGES:
			return { ...state, transcriptMessages: action.messages };
		case CallActionType.UPDATE_TRANSCRIPT_MESSAGES: {
			const updated = action.updater(state.transcriptMessages);
			return updated === state.transcriptMessages ? state : { ...state, transcriptMessages: updated };
		}
		case CallActionType.SYNC_SESSION: {
			if (state.sessionStatus === action.status && state.isMuted === action.muted) return state;
			return { ...state, sessionStatus: action.status, isMuted: action.muted };
		}
		default:
			return state;
	}
}

// Previously appended a <link> on every mount with no cleanup/dedup, stacking a duplicate
// onto the host page on each destroy/re-init cycle.
export const ensureWidgetFontLoaded = (href: string) => {
	if (typeof document === "undefined") return;
	if (document.querySelector(`link[href="${href}"]`)) return;

	const font = document.createElement("link");
	font.href = href;
	font.rel = "stylesheet";
	document.head.appendChild(font);
};
