import events from "events";
import { type UA as IUA, WebSocketInterface, UA } from "jssip";
import type { UAEventMap } from "jssip/lib/UA";
import { SipSession } from "./SipSession";
import type { TExtendedRTCSession } from "../types";

interface ClientSettings {
	wsUri: string;
	pcConfig?: RTCConfiguration;
}

interface Client {
	fullUsername: string;
	/** Absent for runtime endpoints. */
	password?: string;
	username?: string;
	/** Caller identity for the From URI of runtime endpoints, which have no realm. */
	userId?: string;
	/** Present only for runtime (org/project/endpoint-backed) endpoints — absent
	 *  for legacy ones, which keeps the widget working against old endpoint
	 *  configs without any extra headers being sent. */
	organisationId?: string;
	projectId?: string;
	endpointId?: string;
}

/** From the handshake of a runtime endpoint; see `call()`. */
export interface CallTicket {
	callTicket?: string;
	/** The ticket's `sub`. */
	userId?: string;
}

// A compact JWS is three base64url segments. Checking the shape keeps CR/LF or a
// second header out of the INVITE if the handshake response is tampered with.
const CALL_TICKET_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_CALL_TICKET_LENGTH = 4096;
// Visible ASCII only. JsSIP escapes the user part; this rules out whitespace,
// control characters and values the UA URI could not have held either.
const SIP_USER_PATTERN = /^[\x21-\x7e]{1,256}$/;

const isCallTicket = (value: unknown): value is string =>
	typeof value === "string" &&
	value.length <= MAX_CALL_TICKET_LENGTH &&
	CALL_TICKET_PATTERN.test(value);
const isSipUser = (value: unknown): value is string =>
	typeof value === "string" && SIP_USER_PATTERN.test(value);

export class SipClient extends events.EventEmitter {
	private _ua: IUA;
	private _pcConfig?: RTCConfiguration;
	private _identityHeaders: string[];
	/** The user part of the UA URI, which JsSIP puts in the From header by default. */
	private _uaUser: string;

	constructor(client: Client, settings: ClientSettings) {
		super();
		this._pcConfig = settings.pcConfig;
		this._identityHeaders =
			client.organisationId && client.projectId
				? [
						`X-Organisation-Id: ${client.organisationId}`,
						`X-Project-Id: ${client.projectId}`,
						...(client.endpointId ? [`X-Endpoint-Id: ${client.endpointId}`] : []),
					]
				: [];

		console.log({ wsUri: settings.wsUri, isRuntime: !!(client.organisationId && client.projectId && client.endpointId) }, "creating a sip client");

		// SC-8: reject cleartext WebSocket — SIP credentials travel over this channel.
		// The server already validates wss:// (vg-api-server click2call.ts Zod schema);
		// this is defense-in-depth so a misconfigured or tampered config can't downgrade.
		const parsedWsUri = new URL(settings.wsUri);
		if (parsedWsUri.protocol !== "wss:") {
			throw new Error(`SipClient requires a wss:// URI, got ${parsedWsUri.protocol}`);
		}

		const socket = new WebSocketInterface(settings.wsUri);

		// The widget only places calls and nothing needs to reach this UA, so it never
		// registers: every REGISTER counts toward drachtio's per-IP spam ban, which
		// trips fast when several callers share one public IP. The SBC admits runtime
		// endpoints by their declared identity headers and challenges legacy ones on
		// the INVITE itself, which JsSIP answers with the credentials below.
		const isRuntime = !!(client.organisationId && client.projectId && client.endpointId);
		this._uaUser = isRuntime
			? client.userId || "anonymous"
			: client.fullUsername.split("@")[0];
		const ua = isRuntime
			? {
					// The host just has to parse — the resolver ignores it.
					uri: `sip:${this._uaUser}@${new URL(settings.wsUri).hostname}`,
					sockets: [socket],
					register: false,
				}
			: {
					uri: `sip:${client.fullUsername}`,
					password: client.password,
					authorization_user: client.username,
					sockets: [socket],
					register: false,
				};

		this._ua = new UA(ua);

		// AU-3: do not spread the client object into events — it carries password.
		["connecting", "connected", "disconnected", "registrationFailed"].forEach((evtName: any) =>
			this._ua.on(evtName as keyof UAEventMap, (data: any) =>
				this.emit(evtName, { ...data })
			)
		);
		this._ua.on("registered", (data: any) => {
			console.log("registered", data);
		})
		this._ua.on("newRTCSession", (data: any) => {
			const rtcSession = data.session;
			this._onSession(rtcSession);
		});
	}

	start() {
		console.log("start()");
		this._ua.start();
	}

	stop() {
		console.log("stop()");
		this._ua.stop();
	}

	/**
	 * `realtimeTranscription` announces `X-VG-C2C-Transcript: 2`: Voice Gateway then sends `_transcription_v2`
	 * snapshots (interim + final, upsert by id) instead of final-only lines. An older gateway ignores the header
	 * and keeps sending v1 lines, which the widget still handles.
	 *
	 * `callTicket` is sent as `X-VG-Call-Ticket`. The SBC refuses the INVITE unless its From user equals the
	 * ticket's `sub`, so `userId` replaces the From user when it differs from the UA's. A malformed ticket is
	 * dropped, and `userId` is ignored without a ticket.
	 */
	call(
		number: string,
		options: { realtimeTranscription?: boolean } & CallTicket = {}
	) {
		console.log(`call() [number: ${number}]`);
		const callTicket = isCallTicket(options.callTicket)
			? options.callTicket
			: undefined;
		if (options.callTicket && !callTicket)
			console.warn("[SipClient] Dropping a malformed call ticket");
		const fromUserName =
			callTicket && isSipUser(options.userId) && options.userId !== this._uaUser
				? options.userId
				: undefined;
		this._ua.call(number, {
			//typings are wrong, see node_modules/jssip/lib/RTCSession.js line 285
			//@ts-ignore
			data: {
				originalNumber: number,
			},
			mediaConstraints: { audio: true, video: false },
			pcConfig: this._pcConfig,
			...(fromUserName ? { fromUserName } : {}),
			extraHeaders: [
				"X-VG-CALL-CLIENT: click-to-call-widget",
				...this._identityHeaders,
				...(options.realtimeTranscription ? ["X-VG-C2C-Transcript: 2"] : []),
				...(callTicket ? [`X-VG-Call-Ticket: ${callTicket}`] : []),
			],
		});
	}

	_onSession(rtcSession: TExtendedRTCSession) {
		const session = new SipSession(rtcSession, {
			pcConfig: this._pcConfig,
			onSession: this._onSession.bind(this),
		});
		this.emit("newRTCSession", session);
		this.emit("session", session);
	}
}
