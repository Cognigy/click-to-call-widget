import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebRTCClient } from "@cognigy/click-to-call-sdk";

import { createWidgetOn } from "../utils/widgetEvents";
import { FakeClient, callSession } from "./fakes/fakeSdkClient";

const asClient = (c: FakeClient) => c as unknown as WebRTCClient;

afterEach(() => vi.restoreAllMocks());

describe("widget.on", () => {
	it("delivers a legacy session on newRTCSession and session", () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const client = new FakeClient();
		const on = createWidgetOn(asClient(client));
		const viaNew = vi.fn();
		const viaSession = vi.fn();
		on("newRTCSession", viaNew);
		on("session", viaSession);

		client.emit("sessionCreated", callSession("s-1"));

		expect(viaNew).toHaveBeenCalledTimes(1);
		expect(viaNew.mock.calls[0][0].id).toBe("s-1");
		expect(viaSession.mock.calls[0][0]).toBe(viaNew.mock.calls[0][0]);
	});

	it("warns once per widget that the legacy session API is deprecated", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const on = createWidgetOn(asClient(new FakeClient()));
		on("newRTCSession", () => {});
		on("session", () => {});
		on("newRTCSession", () => {});

		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0][0]).toContain("deprecated");
		expect(warn.mock.calls[0][0]).toContain("sessionCreated");
	});

	it("builds the legacy shim only when a legacy event is used", () => {
		const client = new FakeClient();
		const on = createWidgetOn(asClient(client));
		on("sessionCreated", () => {});
		expect(client.listenerCount("sessionCreated")).toBe(1);
		expect(client.listenerCount("ringing")).toBe(0);
	});

	it("passes SDK events straight through, without warning", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const client = new FakeClient();
		const on = createWidgetOn(asClient(client));
		const ended = vi.fn();
		on("ended", ended);

		const info = { originator: "remote", cause: "Terminated", description: null };
		client.emit("ended", callSession("s-1", "ended"), info);

		expect(ended).toHaveBeenCalledWith(expect.objectContaining({ id: "s-1" }), info);
		expect(warn).not.toHaveBeenCalled();
	});

	it("wraps connection payloads in an object", () => {
		const client = new FakeClient();
		const on = createWidgetOn(asClient(client));
		const connected = vi.fn();
		on("connected", connected);
		client.emit("connected");
		expect(connected).toHaveBeenCalledWith({});
	});

	it("is inert without WebRTC, also for legacy events", () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const on = createWidgetOn(null);
		expect(() => on("newRTCSession", () => {})).not.toThrow();
		expect(() => on("ended", () => {})).not.toThrow();
	});
});
