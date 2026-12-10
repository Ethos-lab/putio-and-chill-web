import { describe, expect, it } from "vitest";
import { CreditsTracker, MARKER_WAIT_MS } from "./creditsTracker";
import type { ChapterMark, MarkerSource } from "./markers";

const source = (answer: number | undefined, gate?: Promise<void>): MarkerSource => ({
  canHaveMarkers: true,
  introRange: async () => undefined,
  creditsStart: async () => { await gate; return answer; },
});

describe("credits tracker", () => {
  it("without a source: no hold, the estimate", () => {
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true });
    expect(t.isHolding).toBe(false);
    expect(t.resolve(2400, [])).toEqual({ seconds: 2316, source: "estimate" });
  });
  it("learned timing from the start", () => {
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true, learned: 70 });
    expect(t.resolve(2400, [])?.source).toBe("learned");
  });
  it("holds up to 5 s from the first tick with a running time while the server is asked", async () => {
    let now = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = new CreditsTracker(() => now);
    t.start({ source: source(2300, gate), itemID: "x", isEpisode: true });
    expect(t.isHolding).toBe(true);
    t.resolve(2400, []);
    now = MARKER_WAIT_MS - 1;
    expect(t.isHolding).toBe(true);
    now = MARKER_WAIT_MS;
    expect(t.isHolding).toBe(false);
    release();
    await t.settled();
    expect(t.resolve(2400, [])).toEqual({ seconds: 2300, source: "server" });
  });
  it("no marker releases the hold too", async () => {
    const t = new CreditsTracker(() => 0);
    t.start({ source: source(undefined), itemID: "x", isEpisode: true });
    await t.settled();
    expect(t.isHolding).toBe(false);
    expect(t.resolve(2400, [])?.source).toBe("estimate");
  });
  it("start after cancel (StrictMode) works again: the hold restarts and the answer counts", async () => {
    let now = 0;
    const t = new CreditsTracker(() => now);
    t.start({ source: source(2300), itemID: "x", isEpisode: true });
    t.resolve(2400, []);
    t.cancel();
    t.start({ source: source(2300), itemID: "x", isEpisode: true });
    expect(t.isHolding).toBe(true);
    t.resolve(2400, []);
    now = MARKER_WAIT_MS - 1;
    expect(t.isHolding).toBe(true); // a fresh 5 s from the new first tick, not the old one
    await t.settled();
    expect(t.resolve(2400, [])).toEqual({ seconds: 2300, source: "server" });
  });
  it("resolving the same again is cheap", () => {
    const none: ChapterMark[] = [];
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true });
    t.resolve(2400, none);
    const n = t.resolutions;
    for (let i = 0; i < 5; i++) t.resolve(2400, none);
    expect(t.resolutions).toBe(n);
  });
  it("one lesson per play; Watch Credits teaches nothing", () => {
    const t = new CreditsTracker(() => 0);
    t.start({ isEpisode: true });
    expect(t.learn({ position: 2290, duration: 2400, chapters: [], playStartedAt: 0, pressedNext: true })).toBe(2290);
    expect(t.learn({ position: 2290, duration: 2400, chapters: [], playStartedAt: 0, pressedNext: false })).toBeUndefined();
    const w = new CreditsTracker(() => 0);
    w.start({ isEpisode: true });
    w.watchCreditsChosen();
    expect(w.learn({ position: 2290, duration: 2400, chapters: [], playStartedAt: 0, pressedNext: false })).toBeUndefined();
  });
  it("an answer after cancel changes nothing", async () => {
    const t = new CreditsTracker(() => 0);
    t.start({ source: source(2300), itemID: "x", isEpisode: true });
    t.cancel();
    await t.settled();
    expect(t.resolve(2400, [])?.source).toBe("estimate");
  });
});
