import { describe, expect, it } from "vitest";
import { KEEP_REMOVALS_MS, mergeChanges, mergeRatings, mergeWatchLog, savedTitleID, savedTitles, untrackedChanges, WATCH_LOG_LIMIT } from "./logs";
import type { MyListChange, SavedTitle, TitleRating, WatchLogEntry } from "./profileFile";

const t0 = 1_800_000_000_000;
const day = 86_400_000;
const heat: SavedTitle = { tmdbID: 949, kind: "movie", title: "Heat", year: 1995 };
const dune: SavedTitle = { tmdbID: 438631, kind: "movie", title: "Dune" };
const change = (title: SavedTitle, at: number, removed = false): MyListChange => ({ title, at, removed });

describe("My List log", () => {
  it("ids", () => expect(savedTitleID(heat)).toBe("movie-949"));
  it("a removal after a save wins in both orders", () => {
    const save = change(heat, t0 + 1000), removal = change(heat, t0 + 2000, true);
    expect(mergeChanges([save], [removal], t0 + 3000)).toEqual([removal]);
    expect(mergeChanges([removal], [save], t0 + 3000)).toEqual([removal]);
    expect(savedTitles(mergeChanges([save], [removal], t0 + 3000))).toEqual([]);
  });
  it("a tie keeps the first copy's", () => {
    const a = change(heat, t0), b = change(heat, t0, true);
    expect(mergeChanges([a], [b], t0)).toEqual([a]);
  });
  it("drops removals older than 90 days, keeps saves", () => {
    expect(KEEP_REMOVALS_MS).toBe(90 * day);
    const now = t0 + 91 * day;
    expect(mergeChanges([change(heat, t0, true), change(dune, t0)], [], now)).toEqual([change(dune, t0)]);
    expect(mergeChanges([change(heat, t0, true)], [], t0 + 89 * day)).toHaveLength(1);
  });
  it("newest first, then id descending", () => {
    const a = change(heat, t0), b = change(dune, t0), c = change({ ...heat, tmdbID: 1 }, t0 + 5);
    expect(mergeChanges([a, b], [c], t0).map((x) => savedTitleID(x.title))).toEqual(["movie-1", "movie-949", "movie-438631"]);
  });
  it("untracked titles join as saves from long ago, in their order", () => {
    expect(untrackedChanges([heat, dune], [])).toEqual([change(heat, 2000), change(dune, 1000)]);
    expect(untrackedChanges([heat, dune], [change(heat, t0)])).toEqual([change(dune, 1000)]);
  });
});

describe("watch log", () => {
  const entry = (fileID: number, at: number, extra: Partial<WatchLogEntry> = {}): WatchLogEntry => ({ fileID, seconds: 10, at, ...extra });
  it("one entry per file, its newest, newest first", () => {
    const merged = mergeWatchLog([entry(1, t0), entry(2, t0 + 5)], [entry(1, t0 + 9, { name: "later" }), entry(3, t0 + 1)]);
    expect(merged.map((e) => [e.fileID, e.at])).toEqual([[1, t0 + 9], [2, t0 + 5], [3, t0 + 1]]);
    expect(merged[0]!.name).toBe("later");
  });
  it("a tie keeps the first copy's; equal times order by file id descending", () => {
    const merged = mergeWatchLog([entry(1, t0, { name: "a" }), entry(7, t0)], [entry(1, t0, { name: "b" })]);
    expect(merged.map((e) => e.fileID)).toEqual([7, 1]);
    expect(merged[1]!.name).toBe("a");
  });
  it("keeps 40", () => {
    expect(WATCH_LOG_LIMIT).toBe(40);
    const many = Array.from({ length: 60 }, (_, i) => entry(i + 1, t0 + i));
    const merged = mergeWatchLog(many, []);
    expect(merged).toHaveLength(40);
    expect(merged[0]!.fileID).toBe(60);
    expect(mergeWatchLog(many, [], 5)).toHaveLength(5);
  });
});

describe("ratings", () => {
  const r = (value: number | null, at: number): TitleRating => ({ value, at });
  it("the newest wins in both orders", () => {
    const a = { "m:603": r(6, t0), "e:1:2:4": r(9, t0 + 5) };
    const b = { "m:603": r(8, t0 + 1), "e:1:2:4": r(3, t0), "m:1": r(10, t0) };
    const expected = { "m:603": r(8, t0 + 1), "e:1:2:4": r(9, t0 + 5), "m:1": r(10, t0) };
    expect(mergeRatings(a, b)).toEqual(expected);
    expect(mergeRatings(b, a)).toEqual(expected);
  });
  it("the same ms: a clear beats a rating, of two ratings the higher", () => {
    const rated = { "m:1": r(7, t0) }, cleared = { "m:1": r(null, t0) }, other = { "m:1": r(4, t0) };
    expect(mergeRatings(rated, cleared)).toEqual(cleared);
    expect(mergeRatings(cleared, rated)).toEqual(cleared);
    expect(mergeRatings(rated, other)).toEqual(rated);
    expect(mergeRatings(other, rated)).toEqual(rated);
  });
});
