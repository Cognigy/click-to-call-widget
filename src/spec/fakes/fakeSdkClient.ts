import { vi } from "vitest";

// Just enough of WebRTCClient for widget.on and the legacy shim: events plus the call methods.
export class FakeClient {
	private handlers = new Map<string, Set<(...args: any[]) => void>>();
	// The SDK tags each RTCSession with its session id in `data.sessionId`.
	rawSession: unknown = { data: { sessionId: "s-1" } };
	sendInfo = vi.fn(async (_text: string, _data?: Record<string, unknown>) => {});
	endCall = vi.fn(async () => {});
	mute = vi.fn(async () => {});
	unmute = vi.fn(async () => {});
	sendDTMF = vi.fn(async (_tones: string | number) => {});

	on(event: string, handler: (...args: any[]) => void) {
		if (!this.handlers.has(event)) this.handlers.set(event, new Set());
		this.handlers.get(event)!.add(handler);
		return this;
	}
	off(event: string, handler: (...args: any[]) => void) {
		this.handlers.get(event)?.delete(handler);
		return this;
	}
	emit(event: string, ...args: any[]) {
		for (const handler of [...(this.handlers.get(event) ?? [])]) handler(...args);
	}
	listenerCount(event: string) {
		return this.handlers.get(event)?.size ?? 0;
	}
	getRawSession() {
		return this.rawSession;
	}
	getState() {
		return { status: "idle", muted: false, session: null };
	}
}

export const callSession = (id: string, status = "init") => ({
	id,
	status,
	direction: "outgoing",
	startTime: new Date(),
	duration: 0,
	muted: false,
	localHold: false,
	remoteHold: false,
});
