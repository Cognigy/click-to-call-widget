import type { EventName, WebRTCClient } from "@cognigy/click-to-call-sdk";

import { createLegacyWidgetApi, type LegacyWidgetApi } from "../legacy/legacyWidgetApi";

type Handler = (...args: any[]) => void;

// Connection events that used to pass an object; keep that so `({ code })` handlers don't throw.
const CONNECTION_EVENTS = new Set<string>(["connecting", "connected", "disconnected"]);

// Pre-SDK events that deliver a legacy session object: deprecated, still supported.
const LEGACY_SESSION_EVENTS = new Set<string>(["newRTCSession", "session"]);

/**
 * `widget.on(event, handler)`. SDK event names go straight to the SDK client. The legacy
 * `newRTCSession`/`session` events go to the compatibility shim, which is built on first use.
 * Inert without WebRTC. Listeners go away with `client.destroy()`.
 */
export function createWidgetOn(client: WebRTCClient | null) {
	let legacy: LegacyWidgetApi | null = null;
	let warned = false;

	return (event: string, handler: Handler): void => {
		if (LEGACY_SESSION_EVENTS.has(event)) {
			if (!warned) {
				warned = true;
				console.warn(
					`[webrtc-widget] widget.on("${event}") is deprecated but still supported. New features ship only as @cognigy/click-to-call-sdk events such as "sessionCreated"; see "Legacy session API" in the widget README.`
				);
			}
			legacy ??= createLegacyWidgetApi(client);
			legacy.on(event, handler);
			return;
		}
		if (!client) return;
		const listener = CONNECTION_EVENTS.has(event)
			? (data?: object) => handler({ ...data })
			: handler;
		client.on(event as EventName, listener as never);
	};
}
