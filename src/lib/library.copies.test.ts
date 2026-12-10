import { beforeEach, describe, expect, it } from "vitest";
import type { PutioClient, PutioFile } from "../api/putio";
import { LibraryIndex, type LibraryEntry } from "./library";
import { memoryLocalStorage } from "./testStorage";

beforeEach(() => { memoryLocalStorage(); });

const t0 = 1_800_000_000_000;
const file = (id: number, name: string, extra: Partial<PutioFile> = {}): PutioFile => ({ id, name, file_type: "VIDEO", ...extra });

/** Movies 1, 2 (Dune, 693134); episodes 3, 4 (S01E01) and 5 (S01E02) of 95396; 6 is a show with Dune's TMDB id. */
async function library(starts: Record<number, number> = {}) {
  const tree: Record<number, PutioFile[]> = {
    0: [{ id: 90, name: "Movies", file_type: "FOLDER" }, { id: 91, name: "TV Series", file_type: "FOLDER" }],
    90: [file(1, "Dune.2021.1080p.mkv", { start_from: starts[1] }), file(2, "Dune.2021.2160p.mkv", { start_from: starts[2] })],
    91: [file(3, "Severance.S01E01.1080p.mkv"), file(4, "Severance.S01E01.720p.mkv"), file(5, "Severance.S01E02.1080p.mkv"), file(6, "Odd.S01E01.mkv")],
  };
  const putio = { list: async (id: number) => ({ files: tree[id] ?? [] }) } as unknown as PutioClient;
  const search = async (kind: "movie" | "tv", title: string) =>
    kind === "movie" ? [{ tmdbID: 693134, title: "Dune", year: 2021 }] : title.startsWith("Odd") ? [{ tmdbID: 693134, title: "Odd", year: 2020 }] : [{ tmdbID: 95396, title: "Severance", year: 2022 }];
  const index = new LibraryIndex();
  await index.refresh(putio, search);
  return index;
}
const entry = (lib: LibraryIndex, id: number) => lib.entries.find((e) => e.id === id)!;

describe("switching version partway through", () => {
  it("another copy starts where the first was left", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    expect(lib.resumeForTitleOf(entry(lib, 2))).toEqual({ seconds: 3733, fromCopy: 1 });
  });
  it("the newest position wins", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    lib.noteProgress(2, 1200, 9000, t0 + 60_000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(1200);
  });
  it("a copy with its own newer position keeps it", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    lib.noteProgress(2, 1200, 9000, t0 + 60_000);
    expect(lib.resumeForTitleOf(entry(lib, 2))).toEqual({ seconds: 1200 });
  });
  it("episodes carry only between copies of the same episode", async () => {
    const lib = await library();
    lib.noteProgress(3, 900, 3000, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 4))).toBe(900);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 5))).toBe(0);
  });
  it("a movie and a show with the same TMDB id don't share", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 6))).toBe(0);
  });
  it("a copy watched to the end starts another at 0, not at its older position", async () => {
    const lib = await library();
    lib.noteProgress(1, 3000, 9000, t0);
    lib.noteWatched(2, 9000, t0 + 60_000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(0);
  });
  it("a position in the credits counts as watched", async () => {
    const lib = await library();
    lib.noteProgress(2, 5, 7200, t0 - 1000);      // a peek: copy 2's length is known
    lib.noteProgress(1, 7000, 7200, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(0);
  });
  it("a position past a shorter copy's end starts it over", async () => {
    const lib = await library();
    lib.noteProgress(2, 5, 3000, t0 - 1000);
    lib.noteProgress(1, 3500, 9000, t0);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(0);
  });
  it("a new copy not in the library yet carries too", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    const fresh: LibraryEntry = { id: 9, name: "Dune.2021.REMUX.mkv", startFrom: 0, match: entry(lib, 1).match };
    expect(lib.resumeSecondsForTitleOf(fresh)).toBe(3733);
  });
  it("a short peek at another copy doesn't hide the real position", async () => {
    const lib = await library();
    lib.noteProgress(1, 3733, 9000, t0);
    lib.noteProgress(2, 5, 9000, t0 + 60_000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(3733);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(3733);
  });
  it("put.io-only positions go by the furthest; a copy's own wins when none is stamped", async () => {
    const lib = await library({ 1: 3000, 2: 1200 });
    expect(lib.resumeSecondsForTitleOf(entry(lib, 1))).toBe(3000);
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(1200);
  });
  it("a put.io-only short peek is ignored", async () => {
    const lib = await library({ 1: 3000, 2: 5 });
    expect(lib.resumeSecondsForTitleOf(entry(lib, 2))).toBe(3000);
  });
});

describe("Recently Added", () => {
  it("shows each title once, whatever copies there are", async () => {
    const lib = await library();
    const keys = lib.recentlyAdded().map((e) => `${e.match?.kind}-${e.match?.tmdbID}`);
    expect(keys.filter((k) => k === "movie-693134")).toHaveLength(1);
    expect(keys.filter((k) => k === "tv-95396")).toHaveLength(1);
  });
});
