import { describe, it, expect } from "vitest";
import { getLocalStore, nextStaleAt, resolveUserId, setLocalStore, settleStaleInterimMessages } from "../helpers";
import { COGNIGY_WEBRTC_OPTIONS } from "../constants/constants";
import type { TranscriptMessage } from "../components/TranscriptDisplay";

const msg = (id: string, text: string, interim = false): TranscriptMessage => ({
	id,
	text,
	originator: id.startsWith("u") ? "user" : "bot",
	timestamp: 0,
	interim,
});

describe("resolveUserId", () => {
	it("explicit userId wins and is not persisted", () => {
		expect(resolveUserId("custom-user-123", "Voice Gateway #0f07")).toBe(
			"custom-user-123"
		);
		expect(getLocalStore(COGNIGY_WEBRTC_OPTIONS)).toBeNull();
	});

	it("stored userId is reused", () => {
		setLocalStore(COGNIGY_WEBRTC_OPTIONS, { userId: "stored-user" });

		expect(resolveUserId(undefined, "Voice Gateway #0f07")).toBe("stored-user");
	});

	it("generated userId matches the pattern and merges into stored options", () => {
		setLocalStore(COGNIGY_WEBRTC_OPTIONS, { other: "keep-me" });

		const userId = resolveUserId(undefined, "Voice Gateway #0f07");

		expect(userId).toMatch(/^webrtc-voicegateway0f07-[A-Za-z0-9]{8}$/);
		expect(getLocalStore(COGNIGY_WEBRTC_OPTIONS)).toEqual({
			other: "keep-me",
			userId,
		});
	});

	it('empty endpoint name falls back to "endpoint"', () => {
		expect(resolveUserId(undefined, "")).toMatch(
			/^webrtc-endpoint-[A-Za-z0-9]{8}$/
		);
	});
});

describe("settleStaleInterimMessages", () => {
	const at = (entries: Array<[string, number]>) => new Map(entries);

	it("settles only the bubbles whose own last update is stale", () => {
		const prev = [msg("b1", "Hi", true), msg("b2", "There", true), msg("u1", "Yes")];
		const next = settleStaleInterimMessages(prev, at([["b1", 0], ["b2", 4_000]]), 5_000, 5_000);
		expect(next.map((m) => m.interim)).toEqual([false, true, false]);
		expect(next[2]).toBe(prev[2]);
	});

	it("returns the same list when nothing is stale, so no re-render", () => {
		const prev = [msg("b1", "Hi", true), msg("u1", "Yes")];
		expect(settleStaleInterimMessages(prev, at([["b1", 4_999]]), 5_000, 5_000)).toBe(prev);
		expect(settleStaleInterimMessages([msg("u1", "Yes")], at([]), 99_999, 5_000)).toEqual([msg("u1", "Yes")]);
	});
});

describe("nextStaleAt", () => {
	it("is the earliest due time of the interim bubbles, ignoring settled ones", () => {
		const seen = new Map<string, { text: string; at: number }>();
		const list = [msg("b1", "Hi", true), msg("b2", "There", true), msg("u1", "Yes")];
		expect(nextStaleAt(list, seen, 1_000, 5_000)).toBe(6_000);
		const later = [msg("b1", "Hi", true), msg("b2", "There more", true), msg("u1", "Yes")];
		// b2's text changed at 3 s; b1 did not, so b1 is still the earliest at 6 s: other activity does not postpone it.
		expect(nextStaleAt(later, seen, 3_000, 5_000)).toBe(6_000);
	});

	it("is null when no bubble is interim", () => {
		expect(nextStaleAt([msg("u1", "Yes")], new Map(), 0, 5_000)).toBeNull();
	});
});
