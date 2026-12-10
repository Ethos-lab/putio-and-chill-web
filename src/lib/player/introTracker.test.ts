// Port of IntroTrackerTests; the web waits for the chapters before asking TheIntroDB.
import { beforeEach, describe, expect, it } from "vitest";
import { memoryIntroCache, type IntroCacheStore } from "./introCache";
import { IntroTracker } from "./introTracker";
import type { ChapterMark, MarkerSource } from "./markers";

const D = 2600, DAY = 86_400_000, t0 = 1_000_000_000;
type Answer = { range?: { start: number; end: number } } | "failure";

let answer: Answer;
let asks: { show: number; season: number; episode: number; durationMs?: number }[];
let cache: IntroCacheStore;
const lookup = async (show: number, season: number, episode: number, durationMs?: number, _signal?: AbortSignal) => {
  asks.push({ show, season, episode, durationMs });
  if (answer === "failure") throw new Error("429");
  return answer.range;
};
beforeEach(() => { answer = {}; asks = []; cache = memoryIntroCache(); });

async function tracker(p: { source?: MarkerSource; show?: number; season?: number; episode?: number; duration?: number | null; now?: number } = {}) {
  const t = new IntroTracker({ lookup, cache, now: () => p.now ?? t0 });
  t.start({ source: p.source, itemID: p.source ? "item" : undefined, show: "show" in p ? p.show : 1399,
    season: "season" in p ? p.season : 1, episode: "episode" in p ? p.episode : 2, duration: p.duration === null ? undefined : p.duration ?? D });
  t.chaptersKnown();
  await t.settled();
  return t;
}
const fakeSource = (range?: { start: number; end: number }, gate?: Promise<void>): MarkerSource => ({
  canHaveMarkers: true, introRange: async () => { await gate; return range; }, creditsStart: async () => undefined,
});
const none: ChapterMark[] = [];

describe("the lookup", () => {
  it("movies are never looked up", async () => {
    answer = { range: { start: 0, end: 60 } };
    const t = await tracker({ show: 550, season: undefined, episode: undefined });
    t.resolve(D, [{ name: "Intro", start: 0, duration: 60 }]);
    expect(t.range).toBeUndefined();
    expect(asks).toEqual([]);
    expect(t.update(10, true)).toEqual({ type: "none" });
  });
  it("an unmatched episode isn't looked up", async () => {
    answer = { range: { start: 0, end: 60 } };
    expect((await tracker({ show: undefined })).range).toBeUndefined();
    expect(asks).toEqual([]);
  });
  it("the server marker wins and the database isn't asked", async () => {
    answer = { range: { start: 30, end: 90 } };
    const t = await tracker({ source: fakeSource({ start: 10, end: 70 }) });
    expect(t.range).toEqual({ start: 10, end: 70, source: "server" });
    t.resolve(D, [{ name: "Intro", start: 20, duration: 60 }]);
    expect(t.range?.source).toBe("server");
    expect(asks).toEqual([]);
  });
  it("a chapter beats the database", async () => {
    answer = { range: { start: 30, end: 90 } };
    const t = await tracker();
    expect(t.range).toEqual({ start: 30, end: 90, source: "database" });
    t.resolve(D, [{ name: "Intro", start: 20, duration: 60 }]);
    expect(t.range).toEqual({ start: 20, end: 80, source: "chapter" });
  });
  it("the web asks TheIntroDB only once the chapters are known, and not when they name the intro", async () => {
    answer = { range: { start: 30, end: 90 } };
    const t = new IntroTracker({ lookup, cache, now: () => t0 });
    t.start({ show: 1399, season: 1, episode: 2, duration: D });
    await t.settled();
    expect(asks).toEqual([]);
    t.resolve(D, [{ name: "Opening", start: 20, duration: 60 }]);
    t.chaptersKnown();
    await t.settled();
    expect(t.range).toEqual({ start: 20, end: 80, source: "chapter" });
    expect(asks).toEqual([]);
  });
  it("asks for the episode with its length; an unknown length is left out", async () => {
    answer = { range: { start: 0, end: 45 } };
    expect((await tracker({ season: 3, episode: 4 })).range).toEqual({ start: 0, end: 45, source: "database" });
    expect(asks).toEqual([{ show: 1399, season: 3, episode: 4, durationMs: 2_600_000 }]);
    asks = []; cache = memoryIntroCache();
    await tracker({ duration: null });
    expect(asks[0].durationMs).toBeUndefined();
  });
  it("an implausible server marker falls to the database", async () => {
    answer = { range: { start: 5, end: 65 } };
    expect((await tracker({ source: fakeSource({ start: 0, end: 2 }) })).range).toEqual({ start: 5, end: 65, source: "database" });
  });
  it("a range that turns out past half is dropped", async () => {
    answer = { range: { start: 1000, end: 1060 } };
    const t = await tracker({ duration: null });
    expect(t.range?.source).toBe("database");
    t.resolve(1800, none);
    expect(t.range).toBeUndefined();
  });
});

describe("the cache", () => {
  it("a found range is cached 30 days", async () => {
    answer = { range: { start: 0, end: 45 } };
    await tracker();
    expect(cache.fresh("1399-s1-e2", t0 + 29 * DAY)).toEqual({ start: 0, end: 45 });
    expect(cache.fresh("1399-s1-e2", t0 + 31 * DAY)).toBeUndefined();
    answer = "failure";
    expect((await tracker()).range).toEqual({ start: 0, end: 45, source: "database" });
    expect(asks).toHaveLength(1);
  });
  it("none is cached 3 days", async () => {
    const t = await tracker();
    expect(t.range).toBeUndefined();
    expect(cache.fresh("1399-s1-e2", t0 + 2 * DAY)).toBe("none");
    expect(cache.fresh("1399-s1-e2", t0 + 4 * DAY)).toBeUndefined();
    await tracker();
    expect(asks).toHaveLength(1);
  });
  it("a failure isn't cached", async () => {
    answer = "failure";
    expect((await tracker()).range).toBeUndefined();
    expect(cache.fresh("1399-s1-e2", t0)).toBeUndefined();
    answer = { range: { start: 0, end: 45 } };
    expect((await tracker()).range).toEqual({ start: 0, end: 45, source: "database" });
    expect(asks).toHaveLength(2);
  });
  it("a cancelled lookup changes nothing", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = new IntroTracker({ lookup, cache, now: () => t0 });
    t.start({ source: fakeSource({ start: 0, end: 60 }, gate), itemID: "item", show: 1399, season: 1, episode: 2, duration: D });
    t.chaptersKnown();
    t.cancel();
    release();
    await t.settled();
    expect(t.range).toBeUndefined();
    expect(asks).toEqual([]);
  });
});

describe("the Skip Intro window", () => {
  const found = async (range = { start: 10, end: 70 }) => { answer = { range }; return tracker(); };
  it("offered from the start to 2 s before the end", async () => {
    const t = await found();
    expect([9.9, 10, 40, 67.9, 68, 70].map((p) => t.update(p, false).type)).toEqual(["none", "offer", "offer", "offer", "none", "none"]);
  });
  it("nothing before the range is found", async () => {
    expect((await tracker()).update(20, true).type).toBe("none");
  });
  it("skipping hides the offer until the viewer goes back", async () => {
    const t = await found();
    expect(t.update(20, false).type).toBe("offer");
    t.skipped();
    expect(t.update(20.5, false).type).toBe("none");
    expect(t.update(70, false).type).toBe("none");
    expect(t.update(15, false).type).toBe("offer");
  });
  it("auto-skips once inside the intro", async () => {
    const t = await found();
    expect(t.update(5, true)).toEqual({ type: "none" });
    expect(t.update(10.5, true)).toEqual({ type: "autoSkip", to: 70 });
    expect(t.update(11, true).type).toBe("none");
    expect(t.update(70, true).type).toBe("none");
    expect(t.update(20, true).type).toBe("offer");
    expect(t.update(80, true).type).toBe("none");
    expect(t.update(12, true).type).toBe("offer");
  });
  it("no auto skip in the last 5 s, and it is spent on the first entry", async () => {
    const t = await found();
    expect(t.update(66, true).type).toBe("offer");
    expect(t.update(75, true).type).toBe("none");
    expect(t.update(20, true).type).toBe("offer");
  });
  it("auto skip off only offers", async () => {
    expect((await found()).update(10.5, false).type).toBe("offer");
  });
  it("a range found mid-intro auto-skips then", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = new IntroTracker({ lookup, cache, now: () => t0 });
    t.start({ source: fakeSource({ start: 10, end: 70 }, gate), itemID: "item", show: 1399, season: 1, episode: 2, duration: D });
    expect(t.update(20, true).type).toBe("none");
    release();
    await t.settled();
    expect(t.update(21, true)).toEqual({ type: "autoSkip", to: 70 });
  });
  it("resolving the same again is cheap", async () => {
    const t = await found();
    const chapters = [{ name: "Part 1", start: 0, duration: 1000 }];
    t.resolve(D, chapters);
    const before = t.resolutions;
    for (let i = 0; i < 10; i++) t.resolve(D, chapters);
    expect(t.resolutions).toBe(before);
  });
});

describe("a restart", () => {
  it("start() resets the previous play's state", async () => {
    answer = { range: { start: 10, end: 70 } };
    const t = await tracker();
    expect(t.range?.source).toBe("database");
    t.update(20, true);
    t.start({ show: 1399, season: 1, episode: 3, duration: D });
    expect(t.range).toBeUndefined();
    expect(t.update(20, true).type).toBe("none");
    t.chaptersKnown();
    await t.settled();
    expect(t.range).toEqual({ start: 10, end: 70, source: "database" });
    expect(t.update(20, true)).toEqual({ type: "autoSkip", to: 70 });
  });
  it("a stale answer after a restart changes nothing", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = new IntroTracker({ lookup, cache, now: () => t0 });
    t.start({ source: fakeSource({ start: 10, end: 70 }, gate), itemID: "item", show: 1399, season: 1, episode: 2, duration: D });
    t.cancel();
    t.start({ show: 1399, season: 1, episode: 3, duration: D });
    release();
    await t.settled();
    expect(t.range).toBeUndefined();
  });
  it("a stale database answer after a restart changes nothing and is not cached", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = async () => { await gate; return { start: 10, end: 70 }; };
    const t = new IntroTracker({ lookup: slow, cache, now: () => t0 });
    t.start({ show: 1399, season: 1, episode: 2, duration: D });
    t.chaptersKnown();
    t.start({ show: 1399, season: 1, episode: 3, duration: D });
    release();
    await t.settled();
    await new Promise((r) => setTimeout(r, 0)); // the old play's answer lands
    expect(t.range).toBeUndefined();
    expect(cache.fresh("1399-s1-e2", t0)).toBeUndefined(); // aborted by the restart: not cached
    expect(cache.fresh("1399-s1-e3", t0)).toBeUndefined();
  });
  it("a movie after an episode forgets the episode", async () => {
    answer = { range: { start: 10, end: 70 } };
    const t = await tracker();
    t.start({});
    t.chaptersKnown();
    await t.settled();
    expect(t.range).toBeUndefined();
  });
  it("start() and cancel() abort the ask in flight, and an aborted answer isn't cached", async () => {
    const signals: AbortSignal[] = [];
    const t = new IntroTracker({ lookup: (_a, _b, _c, _d, signal) => { signals.push(signal!); return new Promise(() => {}); }, cache, now: () => t0 });
    t.start({ show: 1399, season: 1, episode: 2, duration: D });
    t.chaptersKnown();
    expect(signals[0].aborted).toBe(false);
    t.start({ show: 1399, season: 1, episode: 3, duration: D });
    expect(signals[0].aborted).toBe(true);
    t.chaptersKnown();
    t.cancel();
    expect(signals[1].aborted).toBe(true);
  });
  it("an answer that arrives after cancel is neither used nor cached", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = async () => { await gate; return { start: 10, end: 70 }; };
    const t = new IntroTracker({ lookup: slow, cache, now: () => t0 });
    t.start({ show: 1399, season: 1, episode: 2, duration: D });
    t.chaptersKnown();
    t.cancel();
    release();
    await t.settled();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.range).toBeUndefined();
    expect(cache.fresh("1399-s1-e2", t0)).toBeUndefined();
  });
});
