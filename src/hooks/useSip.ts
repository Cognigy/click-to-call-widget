import { useCallback, useEffect, useRef } from "react";
import { type CallTicket, SipClient } from "../utils/SipClient";
import * as sounds from "../constants/sounds";
import type { SipSession } from "../utils/SipSession";
import {
	useWebrtcContext,
	useWebrtcEndpointUrl,
} from "../components/WebrtcContextProvider";

/**
 * Fetches a fresh handshake for its call ticket: the ticket is valid for 120 s and
 * single use, so the one from the config load cannot serve a later call. Any
 * failure yields no ticket and the call still goes out, because only an SBC under
 * the FedRAMP profile requires one; it then refuses the INVITE like any other.
 */
async function fetchCallTicket(
	endpointUrl: string,
	userId?: string
): Promise<CallTicket> {
	if (!endpointUrl) return {};
	try {
		const url = new URL(endpointUrl, window.location.href);
		if (userId) url.searchParams.set("userId", userId);
		const response = await fetch(url);
		if (!response.ok)
			throw new Error(`handshake returned HTTP ${response.status}`);
		const data = await response.json();
		const { callTicket, userId: ticketUserId } =
			data?.endpointSettings?.sipConnectivityInfo ?? {};
		return { callTicket, userId: ticketUserId };
	} catch (error) {
		console.warn("[useSip] No call ticket, calling without one:", error);
		return {};
	}
}

export default function useSip() {
	const config = useWebrtcContext();
	const endpointUrl = useWebrtcEndpointUrl();

	// sip user agent for currently-selected client
	const sipclient = useRef<SipClient>(null);
	// current session
	const sessionRef = useRef<SipSession>(null);

	const isRingAudioPlayingRef = useRef(false);
	const ringTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const ringingAudioRef = useRef<HTMLAudioElement | null>(null);
	// Identifies the call placeCall() started; endCall() or unmount clears it, so a
	// ticket that arrives afterwards does not place a call nobody wants any more.
	const callAttemptRef = useRef<object | null>(null);

	// Listeners registered by the embedder through the widget's public `on()`.
	// Kept here, not only on the client, because the client does not exist until
	// the endpoint config has loaded and is replaced whenever the SIP settings
	// change -- a listener attached to one client only would be silently lost.
	const externalListenersRef = useRef<Array<[string, (...args: any[]) => void]>>([]);

	const addExternalListener = useCallback(
		(event: string, handler: (...args: any[]) => void) => {
			externalListenersRef.current.push([event, handler]);
			sipclient.current?.on(event, handler);
		},
		[]
	);

	useEffect(() => {
		// Initialize the ringing audio element after mount to keep render pure
		if (ringingAudioRef.current) {
			return;
		}

		if (typeof Audio === "undefined") {
			// Non-browser environment (e.g., SSR or tests) – skip audio initialization
			return;
		}

		const audio = new Audio();
		audio.loop = true;
		audio.volume = 1;
		audio.onplaying = () => {
			isRingAudioPlayingRef.current = true;
		};
		audio.onpause = () => {
			isRingAudioPlayingRef.current = false;
		};
		ringingAudioRef.current = audio;

		return () => {
			// Cleanup on unmount
			if (ringingAudioRef.current === audio) {
				audio.pause();
				audio.removeAttribute("src");
				audio.load();
				ringingAudioRef.current = null;
				isRingAudioPlayingRef.current = false;
			}
		};
	}, []);
	const stopRingingAudio = () => {
		const audio = ringingAudioRef.current;
		if (!audio) return;
		audio.pause();
		audio.currentTime = 0;
		audio.removeAttribute('src');
		audio.load();
		isRingAudioPlayingRef.current = false;
	};

	/* event handlers for a sip session */
	const addSipSessionEventHandlers = (session: SipSession) => {
		session.on("ringing", () => {
			console.log(`session ${session.id} ringing`);
		});

		session.on("answered", () => {
			console.log(`session ${session.id} answered`);
			session.setActive(true);
			if (!sessionRef?.current) {
				sessionRef.current = session;
			}
		});

		session.on("terminated", () => {
			// dispatch(setVoiceCallState("terminate"));
			console.log(
				// {  },
				`session ${session.id} terminated; status ${session.status}`
			);
			session.setActive(false);
			if (sessionRef?.current) {
				sessionRef.current = null;
			}
		});

		session.on("change", () => {
			console.log(
				`got change event for session ${session.id}, resetting active calls`,
				{
					session,
				}
			);
		});
	};

	/* event handlers for our sip ua */
	const addUAEventListeners = (ua: SipClient) => {
		ua.on("connected", () => {
			console.log("connected");
		});

		ua.on("disconnected", () => {
			console.log("disconnected");
		});

		ua.on("session", (session: SipSession) => {
			console.log({ session }, "got a new session");
			sessionRef.current = session;
			addSipSessionEventHandlers(session);
		});
	};


	// Only the fields the SIP client is built from. Depending on the whole
	// context object recreated the client -- and ran the cleanup's `ua.stop()`,
	// which terminates any active call -- on every `updateSettings()`, even a
	// cosmetic change like a label.
	const sipInfo = config?.endpointSettings?.sipConnectivityInfo;
	const wsUri = sipInfo?.wsUri;
	const realm = sipInfo?.realm;
	const sipUsername = sipInfo?.username;
	const sipPassword = sipInfo?.password;
	const userId = config?.options?.userId;
	const applicationSid = sipInfo?.applicationSid;
	const organisationId = config?.organisationId;
	const projectId = config?.projectId;
	// The handshake sends endpointId for legacy endpoints too; declaring it would
	// drop the credentials and get the call rejected by the SBC.
	const hasLegacyCredentials = !!(realm || applicationSid);
	const endpointId = hasLegacyCredentials ? undefined : config?.endpointSettings?.endpointId;

	useEffect(() => {
		try {
			if (!wsUri) {
				console.warn('[useSip] No wsUri configured, skipping SIP client initialization');
				return;
			}

			const ua = new SipClient(
				{
					fullUsername: `${userId ?? ''}@${realm}`,
					password: sipPassword,
					username: sipUsername,
					userId,
					organisationId,
					projectId,
					endpointId,
				},
				{
					wsUri,
				}
			);
			sipclient.current = ua;
			for (const [event, handler] of externalListenersRef.current) {
				ua.on(event, handler);
			}
			return () => {
				const ua = sipclient.current;
				ua?.stop();
				callAttemptRef.current = null;
				if (ringTimeoutRef.current) {
					clearTimeout(ringTimeoutRef.current);
					ringTimeoutRef.current = null;
				}
				stopRingingAudio();
			};
		} catch (error) {
			console.error('[useSip] Failed to initialize SIP client:', error);
		}
	}, [wsUri, realm, sipUsername, sipPassword, userId, organisationId, projectId, endpointId]);


	const placeCall = (options?: { realtimeTranscription?: boolean }) => {
		if (!sipclient.current) throw new Error('sipclient is not set');
		const ua = sipclient.current;
		ua.start();
		addUAEventListeners(ua);
		sipclient.current = ua;
		if (!ua) return false;

		const audio = ringingAudioRef.current;
		if (audio && !isRingAudioPlayingRef.current && audio.paused) {
			audio.src = sounds.ringing;
			audio.play();
		}

		if (ringTimeoutRef.current) {
			clearTimeout(ringTimeoutRef.current);
		}

		// Only runtime endpoints get a ticket. It is fetched during the ringing
		// lead-in, so the INVITE is not delayed and the ticket is at most ~1.2 s old.
		const ticket = endpointId
			? fetchCallTicket(endpointUrl, userId)
			: undefined;
		const attempt = {};
		callAttemptRef.current = attempt;

		ringTimeoutRef.current = setTimeout(async () => {
			stopRingingAudio();
			// The dialed user part is no longer parsed for routing once identity is
			// declared via headers — it's forwarded as-is for CDR/logging purposes
			// only, so a bare endpointId is enough there; legacy endpoints keep
			// dialing app-<applicationSid>.
			const target = endpointId ?? `app-${applicationSid}`;
			if (!ticket) {
				if (options) ua.call(target, options);
				else ua.call(target);
				return;
			}
			const callTicket = await ticket;
			if (callAttemptRef.current !== attempt) return;
			ua.call(target, { ...options, ...callTicket });
		}, 1200);

		return true;
	};

	const stopCall = () => {
		const ua = sipclient.current;
		if (!ua) return;
		ua.stop();
		callAttemptRef.current = null;

		if (ringTimeoutRef.current) {
			clearTimeout(ringTimeoutRef.current);
			ringTimeoutRef.current = null;
		}
		stopRingingAudio();
	};

	return {
		startCall: placeCall,
		endCall: stopCall,
		userAgentRef: sipclient,
		addExternalListener,
	};
}
