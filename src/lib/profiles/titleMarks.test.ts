import { describe, expect, it } from "vitest";
import { KEEP_UNWATCHED_MS, markWins, mergeMarks, parseTitleKey, pruneMarks, showKey, titleKey } from "./titleMarks";
import type { TitleMark } from "./profileFile";

const t0 = 1_800_000_000_000;
const day = 86_400_000;

describe("keys", () => {
  it("names movies, episodes and shows", () => {
    expect(titleKey({ tmdbID: 603, kind: "movie" })).toBe("m:603");
    expect(titleKey({ tmdbID: 95396, kind: "tv", season: 2, episode: 4 })).toBe("e:95396:2:4");
    expect(showKey(7)).toBe("t:7");
  });
  it("has none for a season pack's file or a person", () => {
    expect(titleKey({ tmdbID: 7, kind: "tv", season: 1 })).toBeUndefined();
    expect(titleKey({ tmdbID: 7, kind: "tv", episode: 1 })).toBeUndefined();
    expect(titleKey({ tmdbID: 7, kind: "person" })).toBeUndefined();
  });
  it("season and episode 0 are real", () => {
    expect(titleKey({ tmdbID: 7, kind: "tv", season: 0, episode: 0 })).toBe("e:7:0:0");
  });
  it("reads keys back", () => {
    expect(parseTitleKey("m:5")).toEqual({ tmdbID: 5, kind: "movie" });
    expect(parseTitleKey("t:5")).toEqual({ tmdbID: 5, kind: "tv" });
    expect(parseTitleKey("e:5:1:2")).toEqual({ tmdbID: 5, kind: "tv", season: 1, episode: 2 });
    for (const bad of ["", "m", "m:", "m:x", "m:1:2", "e:5:1", "e:5:a:2", "x:5", "t:5:1"]) expect(parseTitleKey(bad)).toBeUndefined();
  });
});

describe("markWins", () => {
  const watched: TitleMark = { watched: true, at: t0 };
  const unwatched: TitleMark = { watched: false, at: t0 };
  it("is true with nothing to beat", () => expect(markWins(watched, undefined)).toBe(true));
  it("the newer wins", () => {
    expect(markWins({ watched: true, at: t0 + 1 }, unwatched)).toBe(true);
    expect(markWins({ watched: false, at: t0 - 1 }, watched)).toBe(false);
  });
  it("the same ms: only unwatched over watched", () => {
    expect(markWins(unwatched, watched)).toBe(true);
    expect(markWins(watched, unwatched)).toBe(false);
    expect(markWins(watched, watched)).toBe(false);
    expect(markWins(unwatched, unwatched)).toBe(false);
  });
});

describe("mergeMarks", () => {
  it("keeps the newest per title, whichever copy comes first", () => {
    const a: Record<string, TitleMark> = {
      "m:1": { watched: true, at: t0 }, "m:2": { watched: false, at: t0 + 10_000 }, "m:3": { watched: true, at: t0 },
    };
    const b: Record<string, TitleMark> = {
      "m:1": { watched: false, at: t0 + 5000 }, "m:2": { watched: true, at: t0 + 5000 }, "m:4": { watched: true, at: t0 },
    };
    const merged = {
      "m:1": { watched: false, at: t0 + 5000 }, "m:2": { watched: false, at: t0 + 10_000 },
      "m:3": { watched: true, at: t0 }, "m:4": { watched: true, at: t0 },
    };
    expect(mergeMarks(a, b, t0)).toEqual(merged);
    expect(mergeMarks(b, a, t0)).toEqual(merged);
  });
  it("a tie goes to unwatched in either order", () => {
    const w = { "m:1": { watched: true, at: t0 } }, u = { "m:1": { watched: false, at: t0 } };
    expect(mergeMarks(w, u, t0)).toEqual(u);
    expect(mergeMarks(u, w, t0)).toEqual(u);
  });
});

describe("pruneMarks", () => {
  it("drops unwatched marks 90 days old and keeps watched ones, even 10 years old", () => {
    expect(KEEP_UNWATCHED_MS).toBe(90 * day);
    const old = t0 - 100 * day;
    const marks: Record<string, TitleMark> = {
      "m:1": { watched: false, at: old }, "m:2": { watched: true, at: old }, "m:3": { watched: false, at: t0 - 80 * day },
      "m:4": { watched: false, at: t0 - 90 * day }, "m:5": { watched: true, at: t0 - 3650 * day },
    };
    expect(Object.keys(pruneMarks(marks, t0)).sort()).toEqual(["m:2", "m:3", "m:5"]);
    expect(Object.keys(mergeMarks(marks, {}, t0)).sort()).toEqual(["m:2", "m:3", "m:5"]);
  });
});
