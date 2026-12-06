import type { RTCSession } from "jssip/lib/RTCSession";
import type { ThemeName } from "../constants/themes";
import type { TranscriptMessage } from "../components/TranscriptDisplay";

interface ISipConnectivityInfo {
	wsUri: string;
	/** Legacy credentials; absent for runtime endpoints. */
	username?: string;
	applicationSid?: string;
	password?: string;
	realm?: string;
	/** Runtime endpoints only: compact JWS (120 s, single use) the SBC requires as
	 *  `X-VG-Call-Ticket` under the FedRAMP profile. Absent from older handshakes. */
	callTicket?: string;
	/** The ticket's `sub`; the INVITE's From user must equal it. */
	userId?: string;
}

interface ITranscriptionConfig {
	enabled?: boolean;
	backgroundMode?: 'transparent' | 'custom';
	backgroundColor?: string;
}

interface IDemoPageBackground {
	color?: string;
	mode?: 'color' | 'imageUrl';
	imageUrl?: string;
}

type TWebrtcWidgetPosition = 'centered' | 'bottomRight';

interface IDemoPage {
	background?: IDemoPageBackground;
	position?: TWebrtcWidgetPosition;
}

interface IWebrtcWidgetConfig {
	label?: string;
	tagline?: string;
	active: boolean;
	theme?: ThemeName;
	avatarLogoUrl?: string;
	transcription?: ITranscriptionConfig;
	basePanelBackgroundColor?: string;
	demoPage?: IDemoPage;
}

interface IEndpointSettings {
	snapshotId: string | null;
	endpointUrlToken: string;
	endpointName: string;
	channel: string;
	localeReferenceId: string;
	collectAnalytics: boolean;
	active: boolean;
	version: string;
	sipConnectivityInfo: ISipConnectivityInfo;
	webrtcWidgetConfig: IWebrtcWidgetConfig;
	/** Absent from older endpoint configs. */
	endpointId?: string;
}

interface ISettingsTranscription {
	enabled?: boolean;
}

interface ISettings {
	privacyNotice: IPrivacyNotice;
	transcription?: ISettingsTranscription;
}

interface IPrivacyNotice {
	enabled: boolean;
	text: string;
	cancelButtonText: string;
	submitButtonText: string;
	urlText: string;
	url: string;
}
interface IUi {
	labels: IUiLabels;
}
interface IUiLabels {
	callButton: string;
	endButton: string;
	listenLabel: string;
}
interface IWidgetOverrides {
	theme?: ThemeName;
	avatarLogoUrl?: string;
	tagline?: string;
	transcription?: ITranscriptionConfig;
	basePanelBackgroundColor?: string;
}

interface IOptions {
	userId?: string;
	ui?: IUi;
	widgetOverrides?: IWidgetOverrides;
	demoMode?: boolean;
}

// userId/demoMode and any other top-level IOptions keys are intentionally not
// updateable at runtime; `active` is excluded from webrtcWidgetConfig too.
type IUpdateableSettings = {
	webrtcWidgetConfig?: Partial<Omit<IWebrtcWidgetConfig, 'active'>>;
	settings?: {
		privacyNotice?: Partial<IPrivacyNotice>;
		transcription?: ISettingsTranscription;
	};
};

interface IWidgetInstance {
	on: (event: string, handler: (...args: any[]) => void) => void;
	updateSettings: (settings: IUpdateableSettings) => void;
}

interface IWebrtcContext {
	organisationId: string;
	projectId: string;
	endpointSettings: IEndpointSettings;
	options?: IOptions;
	settings: ISettings;
	/** Accumulated updateSettings() calls. */
	overrides?: IUpdateableSettings;
}
enum ActionTypes {
	SET_DATA = "SET_DATA",
	SET_OPTIONS = "SET_OPTIONS",
	SET_LABELS = "SET_LABELS",
	SET_USER_ID = "SET_USER_ID",
	UPDATE_SETTINGS = "UPDATE_SETTINGS",
}

export type TExtendedRTCSession = Omit<RTCSession, 'sendInfo'> & {
	_connection: RTCSession["connection"];
	sendInfo: (text: string, data: Record<string, any>) => void;
};

export interface IEndInfo {
	originator: string | null;
	cause: string | null;
	description?: string | null;
}

export interface SessionOptions {
	pcConfig?: RTCConfiguration;
	onSession: (rtcSession: TExtendedRTCSession) => void;
}

export interface CallState {
	isCalling: boolean;
	isCallAnswered: boolean;
	isMuted: boolean;
	sessionStatus: string | undefined;
	transcriptMessages: TranscriptMessage[];
	remoteStream: MediaStream | null;
	localStream: MediaStream | null;
}

export enum CallActionType {
	START_CALL = 'START_CALL',
	CALL_ANSWERED = 'CALL_ANSWERED',
	END_CALL = 'END_CALL',
	SET_MUTED = 'SET_MUTED',
	SET_SESSION_STATUS = 'SET_SESSION_STATUS',
	SET_REMOTE_STREAM = 'SET_REMOTE_STREAM',
	SET_LOCAL_STREAM = 'SET_LOCAL_STREAM',
	SET_STREAMS = 'SET_STREAMS',
	SET_TRANSCRIPT_MESSAGES = 'SET_TRANSCRIPT_MESSAGES',
	UPDATE_TRANSCRIPT_MESSAGES = 'UPDATE_TRANSCRIPT_MESSAGES',
	SYNC_SESSION = 'SYNC_SESSION',
}

export type CallAction =
	| { type: CallActionType.START_CALL }
	| { type: CallActionType.CALL_ANSWERED }
	| { type: CallActionType.END_CALL }
	| { type: CallActionType.SET_MUTED; muted: boolean }
	| { type: CallActionType.SET_SESSION_STATUS; status: string | undefined }
	| { type: CallActionType.SET_REMOTE_STREAM; stream: MediaStream | null }
	| { type: CallActionType.SET_LOCAL_STREAM; stream: MediaStream | null }
	| { type: CallActionType.SET_STREAMS; remote: MediaStream | null; local: MediaStream | null }
	| { type: CallActionType.SET_TRANSCRIPT_MESSAGES; messages: TranscriptMessage[] }
	| { type: CallActionType.UPDATE_TRANSCRIPT_MESSAGES; updater: (prev: TranscriptMessage[]) => TranscriptMessage[] }
	| { type: CallActionType.SYNC_SESSION; status: string | undefined; muted: boolean };

export interface UseDemoCallParams {
	isTranscriptionEnabled: boolean | undefined;
	dispatch: (action: CallAction) => void;
}

export type { IWebrtcContext, ISipConnectivityInfo, IOptions, IWebrtcWidgetConfig, IDemoPageBackground, IDemoPage, TWebrtcWidgetPosition, IUpdateableSettings, ISettings, IWidgetInstance };
export { ActionTypes };
