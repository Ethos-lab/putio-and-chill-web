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

function fakeScheduler() {
  const timers: { run: () => void; ms: number; live: boolean }[] = [];
  return {
    timers,
    set: (run: () => void, ms: number) => { const t = { run, ms, live: true }; timers.push(t); return t; },
    clear: (h: unknown) => { (h as { live: boolean }).live = false; },
    fire() { for (const t of timers.splice(0)) if (t.live) t.run(); },
  };
}

describe("credits tracker across restarts", () => {
  it("a stale ask after a restart writes nothing", async () => {
    let releaseA!: () => void;
    const a = source(1000, new Promise<void>((r) => { releaseA = r; }));
    const t = new CreditsTracker(() => 0);
    t.start({ source: a, itemID: "a", isEpisode: true });
    t.start({ source: source(2300), itemID: "b", isEpisode: true });
    await t.settled();
    releaseA();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.resolve(2400, [])).toEqual({ seconds: 2300, source: "server" });
  });
  it("a cancel then a late answer changes nothing", async () => {
    let release!: () => void;
    const t = new CreditsTracker(() => 0);
    t.start({ source: source(2300, new Promise<void>((r) => { release = r; })), itemID: "x", isEpisode: true });
    t.cancel();
    release();
    await t.settled();
    expect(t.resolve(2400, [])?.source).toBe("estimate");
  });
  it("the same item again reuses the answer: one ask, no hold", async () => {
    const s = source(2300);
    const t = new CreditsTracker(() => 0);
    t.start({ source: s, itemID: "x", isEpisode: true });
    await t.settled();
    t.start({ source: s, itemID: "x", isEpisode: true });
    expect(t.asks).toBe(1);
    expect(t.isHolding).toBe(false);
    expect(t.resolve(2400, [])).toEqual({ seconds: 2300, source: "server" });
  });
  it("the same item while its ask is under way: still one ask", async () => {
    let release!: () => void;
    const s = source(2300, new Promise<void>((r) => { release = r; }));
    const t = new CreditsTracker(() => 0);
    t.start({ source: s, itemID: "x", isEpisode: true });
    t.start({ source: s, itemID: "x", isEpisode: true });
    expect(t.asks).toBe(1);
    expect(t.isHolding).toBe(true);
    release();
    await t.settled();
    expect(t.resolve(2400, [])?.source).toBe("server");
  });
  it("another item asks again", async () => {
    const s = source(2300);
    const t = new CreditsTracker(() => 0);
    t.start({ source: s, itemID: "x", isEpisode: true });
    await t.settled();
    t.start({ source: s, itemID: "y", isEpisode: true });
    expect(t.asks).toBe(2);
  });
  it("tells subscribers when the hold ends and when the marker answers", async () => {
    let now = 0;
    let release!: () => void;
    const clock = fakeScheduler();
    const t = new CreditsTracker(() => now, clock);
    let calls = 0;
    const stop = t.subscribe(() => { calls++; });
    t.start({ source: source(2300, new Promise<void>((r) => { release = r; })), itemID: "x", isEpisode: true });
    const afterStart = calls;
    t.resolve(2400, []);
    expect(clock.timers.map((x) => x.ms)).toEqual([MARKER_WAIT_MS]);
    now = MARKER_WAIT_MS;
    clock.fire();
    expect(calls).toBe(afterStart + 1);
    expect(t.holding()).toBe(false);
    release();
    await t.settled();
    expect(calls).toBe(afterStart + 2);
    stop();
  });
});
