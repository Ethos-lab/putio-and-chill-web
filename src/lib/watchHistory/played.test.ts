import { describe, expect, it } from "vitest";
import type { LibraryEntry } from "../library";
import type { TitleMark } from "../profiles/profileFile";
import { playedTitles, seenTitlesNotInLibrary, type PlayedLibrary } from "./played";

const t0 = 1_800_000_000_000;
const movie = (id: number, tmdbID: number, extra: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id, name: `m${id}.mkv`, startFrom: 0, createdAt: "2026-01-02T03:04:05", match: { tmdbID, kind: "movie", title: `Movie ${tmdbID}` }, ...extra,
});
const episode = (id: number, tmdbID: number, season: number, ep: number): LibraryEntry => ({
  id, name: `e${id}.mkv`, startFrom: 0, createdAt: "2026-01-02T03:04:05", match: { tmdbID, kind: "tv", title: `Show ${tmdbID}`, season, episode: ep },
});

function fakeLibrary(entries: LibraryEntry[], state: { watched?: number[]; resume?: Record<number, number>; seen?: Record<number, number>; marks?: Record<string, TitleMark> } = {}): PlayedLibrary {
  return {
    entries,
    isWatched: (id: number) => state.watched?.includes(id) ?? false,
    resumeSeconds: (e: LibraryEntry) => state.resume?.[e.id] ?? 0,
    lastSeen: (id: number) => state.seen?.[id],
    titleMarks: () => state.marks ?? {},
  } as PlayedLibrary;
}

describe("playedTitles", () => {
  it("counts matched files watched or started (30 s or more)", () => {
    const lib = fakeLibrary([movie(1, 949), movie(2, 438631), movie(3, 27205), { ...movie(4, 1), match: undefined }], {
      watched: [1], resume: { 2: 30, 3: 29 }, seen: { 1: t0, 2: t0 + 5 },
    });
    expect(playedTitles(lib).map((t) => [t.title.tmdbID, t.finished, t.lastSeen])).toEqual([[949, true, t0], [438631, false, t0 + 5]]);
  });

  it("an episode stands for its show; finished if any is, the latest time", () => {
    const lib = fakeLibrary([episode(1, 1396, 1, 1), episode(2, 1396, 1, 2)], { watched: [1], resume: { 2: 600 }, seen: { 1: t0, 2: t0 + 9 } });
    expect(playedTitles(lib)).toEqual([{ title: { tmdbID: 1396, kind: "tv", title: "Show 1396" }, finished: true, lastSeen: t0 + 9 }]);
  });

  it("without a watch time, the file's put.io date", () => {
    const lib = fakeLibrary([movie(1, 949)], { watched: [1] });
    expect(playedTitles(lib)[0].lastSeen).toBe(Date.parse("2026-01-02T03:04:05Z"));
  });
});

describe("seenTitlesNotInLibrary", () => {
  it("watched marks of titles with no file here; an episode's mark is its show", () => {
    const lib = fakeLibrary([movie(1, 949)], { marks: {
      "m:949": { watched: true, at: t0 },
      "m:603": { watched: true, at: t0 + 1 },
      "e:1396:1:2": { watched: true, at: t0 + 2 },
      "t:95396": { watched: true, at: 0 },
      "m:27205": { watched: false, at: t0 },
    } });
    expect(seenTitlesNotInLibrary(lib)).toEqual([
      { kind: "tv", tmdbID: 1396, lastSeen: t0 + 2 },
      { kind: "movie", tmdbID: 603, lastSeen: t0 + 1 },
      { kind: "tv", tmdbID: 95396 },
    ]);
  });
});
