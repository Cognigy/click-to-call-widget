import { describe, expect, it, vi } from "vitest";
import { appendLegacyTranscriptMessages, nextStaleAt, settleStaleInterimMessages, toTranscriptUpdate, upsertTranscriptMessage } from "../helpers";
import { SipSession } from "../utils/SipSession";
import { SipClient } from "../utils/SipClient";
import type { TranscriptMessage } from "../components/TranscriptDisplay";

const msg = (id: string, text: string, interim = false): TranscriptMessage => ({
	id,
	text,
	originator: "bot",
	timestamp: 1,
	interim,
});

describe("upsertTranscriptMessage", () => {
	it("appends an unknown id, marked interim until final", () => {
		const next = upsertTranscriptMessage([], { id: "b1", originator: "bot", text: "Hi", final: false }, 5);
		expect(next).toEqual([{ id: "b1", text: "Hi", originator: "bot", timestamp: 5, interim: true }]);
	});

	it("replaces the text of a known id in place and keeps position and first timestamp", () => {
		const prev = [msg("b1", "Hi", true), msg("u1", "Yes")];
		const next = upsertTranscriptMessage(prev, { id: "b1", originator: "bot", text: "Hi there", final: false }, 99);
		expect(next.map((m) => m.text)).toEqual(["Hi there", "Yes"]);
		expect(next[0]?.timestamp).toBe(1);
	});

	it("settles a bubble on final, and a later snapshot with the same id updates it again", () => {
		let list = upsertTranscriptMessage([msg("b1", "Sure.", true)], { id: "b1", originator: "bot", text: "Sure.", final: true }, 2);
		expect(list[0]?.interim).toBe(false);
		list = upsertTranscriptMessage(list, { id: "b1", originator: "bot", text: "Sure. One moment", final: false }, 3);
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({ text: "Sure. One moment", interim: true });
	});

	it("returns the same array when nothing changed", () => {
		const prev = [msg("b1", "Hi", true)];
		expect(upsertTranscriptMessage(prev, { id: "b1", originator: "bot", text: "Hi", final: false }, 2)).toBe(prev);
	});
});

describe("upsertTranscriptMessage with empty text", () => {
	it("does not append a blank bubble for an unknown id", () => {
		const prev: TranscriptMessage[] = [];
		expect(upsertTranscriptMessage(prev, { id: "b1", originator: "bot", text: "  ", final: false }, 1)).toBe(prev);
	});

	it("does not blank out an existing bubble", () => {
		const prev = [msg("b1", "Hi", true)];
		expect(upsertTranscriptMessage(prev, { id: "b1", originator: "bot", text: "", final: true }, 2)).toBe(prev);
	});
});

describe("appendLegacyTranscriptMessages", () => {
	const line = (text: string, timestamp: number, interim?: boolean): TranscriptMessage => ({ id: `${text}-${timestamp}`, text, originator: "bot", timestamp, ...(interim === undefined ? {} : { interim }) });

	it("keeps a v1 line that matches a v2 bubble within one second", () => {
		const prev = [line("Hi", 1000, false)];
		const next = appendLegacyTranscriptMessages(prev, [line("Hi", 1200)]);
		expect(next).toHaveLength(2);
	});

	it("still drops a v1 repeat within one second", () => {
		const prev = [line("Hi", 1000)];
		expect(appendLegacyTranscriptMessages(prev, [line("Hi", 1200)])).toBe(prev);
	});
});

describe("toTranscriptUpdate", () => {
	it("accepts a snapshot and defaults a missing final to false", () => {
		expect(toTranscriptUpdate({ id: "b1", originator: "user", text: "Hello" })).toEqual({ id: "b1", originator: "user", text: "Hello", final: false });
	});
	it.each([
		["no id", { originator: "bot", text: "x" }],
		["unknown originator", { id: "b1", originator: "agent", text: "x" }],
		["no text", { id: "b1", originator: "bot" }],
		["not an object", "x"],
		["null", null],
	])("drops a malformed payload (%s)", (_n, raw) => {
		expect(toTranscriptUpdate(raw)).toBeNull();
	});
});

describe("SipSession.handleNewInfo", () => {
	const run = (body: unknown) => {
		const emit = vi.fn();
		(SipSession.prototype as any).handleNewInfo.call({ emit }, { originator: "remote", info: { body: JSON.stringify(body) } });
		return emit;
	};

	it("emits transcriptionUpdate for an interim v2 snapshot and nothing else", () => {
		const emit = run({ _transcription_v2: { id: "b1", originator: "bot", text: "Hi", final: false } });
		expect(emit).toHaveBeenCalledTimes(1);
		expect(emit).toHaveBeenCalledWith("transcriptionUpdate", { id: "b1", originator: "bot", text: "Hi", final: false });
	});

	it("also emits the public v1-shaped transcription event for a final v2 snapshot", () => {
		const emit = run({ _transcription_v2: { id: "b1", originator: "bot", text: "Hi", final: true } });
		expect(emit).toHaveBeenCalledTimes(2);
		expect(emit).toHaveBeenCalledWith("transcriptionUpdate", { id: "b1", originator: "bot", text: "Hi", final: true });
		expect(emit).toHaveBeenCalledWith("transcription", { originator: "bot", messages: [{ text: "Hi" }] }, { fromV2: true });
	});

	it("does not emit transcription for a blank final snapshot", () => {
		const emit = run({ _transcription_v2: { id: "b1", originator: "bot", text: "  ", final: true } });
		expect(emit).not.toHaveBeenCalledWith("transcription", expect.anything(), expect.anything());
	});

	it("drops a malformed v2 snapshot without emitting newInfo", () => {
		expect(run({ _transcription_v2: { id: "b1" } })).not.toHaveBeenCalled();
	});

	it("still emits v1 transcription lines", () => {
		const emit = run({ _transcription: { originator: "bot", messages: [{ text: "Hi" }] } });
		expect(emit).toHaveBeenCalledWith("transcription", { originator: "bot", messages: [{ text: "Hi" }] });
	});
});

describe("SipClient.call", () => {
	const client = (identity = true) => {
		const call = vi.fn();
		const fake = { _ua: { call }, _pcConfig: undefined, _identityHeaders: identity ? ["X-Organisation-Id: o"] : [] };
		return { call, place: (opts?: { realtimeTranscription?: boolean }) => (SipClient.prototype as any).call.call(fake, "ep-1", opts) };
	};

	it("adds X-VG-C2C-Transcript: 2 only when realtime transcription is asked for", () => {
		const on = client();
		on.place({ realtimeTranscription: true });
		expect(on.call.mock.calls[0]?.[1].extraHeaders).toEqual([
			"X-VG-CALL-CLIENT: click-to-call-widget",
			"X-Organisation-Id: o",
			"X-VG-C2C-Transcript: 2",
		]);

		const off = client();
		off.place();
		expect(off.call.mock.calls[0]?.[1].extraHeaders).toEqual([
			"X-VG-CALL-CLIENT: click-to-call-widget",
			"X-Organisation-Id: o",
		]);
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

	it("a later snapshot with the same id reopens the settled bubble", () => {
		const settled = settleStaleInterimMessages([msg("b1", "Hi", true)], at([["b1", 0]]), 5_000, 5_000);
		const next = upsertTranscriptMessage(settled, { id: "b1", originator: "bot", text: "Hi there", final: false }, 9);
		expect(next[0]).toMatchObject({ text: "Hi there", interim: true });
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
