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

export class SipClient extends events.EventEmitter {
	private _ua: IUA;
	private _pcConfig?: RTCConfiguration;
	private _identityHeaders: string[];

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
		const ua = isRuntime
			? {
					// The host just has to parse — the resolver ignores it.
					uri: `sip:${client.userId || "anonymous"}@${new URL(settings.wsUri).hostname}`,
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
	 */
	call(number: string, options: { realtimeTranscription?: boolean } = {}) {
		console.log(`call() [number: ${number}]`);
		this._ua.call(number, {
			//typings are wrong, see node_modules/jssip/lib/RTCSession.js line 285
			//@ts-ignore
			data: {
				originalNumber: number,
			},
			mediaConstraints: { audio: true, video: false },
			pcConfig: this._pcConfig,
			extraHeaders: [
				"X-VG-CALL-CLIENT: click-to-call-widget",
				...this._identityHeaders,
				...(options.realtimeTranscription ? ["X-VG-C2C-Transcript: 2"] : []),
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
