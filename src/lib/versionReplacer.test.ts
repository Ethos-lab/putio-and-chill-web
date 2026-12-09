import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PutioFile, PutioTransfer } from "../api/putio";
import type { LibraryEntry, LibraryMatch } from "./library";
import type { PendingTransfer } from "./smartGet";
import { oldCopies, placesFrom, replaceOldVersions, seedReplaced, transfersToCancel, versionsReplaced, type CopyPlaces, type ReplaceDeps } from "./versionReplacer";

beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
  } as Storage;
});

const running = (transferID: number, kind: "movie" | "tv", tmdbID: number, season?: number, episode?: number): PendingTransfer =>
  ({ transferID, tmdbID, kind, title: "T", season, episode, releaseName: "r", addedAt: 0 });

describe("transfersToCancel", () => {
  const all = [running(1, "movie", 5), running(2, "movie", 6), running(3, "tv", 9, 2), running(4, "tv", 9, 2, 3), running(5, "tv", 9, 3, 1)];
  const ids = (list: PendingTransfer[]) => list.map((p) => p.transferID);

  it("a movie replaces the same movie's download", () => {
    expect(ids(transfersToCancel({ tmdbID: 5, kind: "movie" }, all))).toEqual([1]);
  });
  it("an episode replaces the same episode, never its season's download", () => {
    expect(ids(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2, episode: 3 }, all))).toEqual([4]);
  });
  it("a season covers its own download and its episodes'", () => {
    expect(ids(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2 }, all))).toEqual([3, 4]);
  });
  it("another season, another title or another kind replaces nothing", () => {
    expect(transfersToCancel({ tmdbID: 9, kind: "tv", season: 4 }, all)).toEqual([]);
    expect(transfersToCancel({ tmdbID: 7, kind: "movie" }, all)).toEqual([]);
    expect(transfersToCancel({ tmdbID: 9, kind: "movie" }, all)).toEqual([]);
  });
  it("a whole show covers all of its downloads", () => {
    expect(ids(transfersToCancel({ tmdbID: 9, kind: "tv" }, all))).toEqual([3, 4, 5]);
  });
  it("an unknown title (tmdb 0) replaces nothing", () => {
    expect(transfersToCancel({ tmdbID: 0, kind: "movie" }, [running(7, "movie", 0)])).toEqual([]);
  });
});

// put.io: Movies (10) / Dune.1080p (11) / 111; Movies / 112 loose; Movies / Dune.2160p (90) / new 901.
// TV Series (20) / Show (21) / Season 1 (22) / Show.S01.720p (28), Show.S01.1080p (29).
const folderNames: Record<number, string> = {
  10: "Movies", 11: "Dune.1080p", 90: "Dune.2160p", 20: "TV Series", 21: "Show", 22: "Season 1", 28: "Show.S01.720p", 29: "Show.S01.1080p", 40: "Elsewhere", 41: "Old.Movie",
};
const folderParents: Record<number, number> = { 10: 0, 11: 10, 90: 10, 20: 0, 21: 20, 22: 21, 28: 22, 29: 22, 40: 0, 41: 40 };
const places: CopyPlaces = { parents: folderParents, names: folderNames, movieRoots: [10], tvRoots: [20] };

const movie = (tmdbID: number, confidence = 1): LibraryMatch => ({ tmdbID, kind: "movie", title: "Dune", confidence });
const episode = (season: number, ep: number): LibraryMatch => ({ tmdbID: 77, kind: "tv", title: "Show", season, episode: ep, confidence: 1 });
const entry = (id: number, parentID: number, match?: LibraryMatch): LibraryEntry =>
  ({ id, name: `${id}.mkv`, startFrom: 0, parentID, folderName: folderNames[parentID], match });

describe("oldCopies", () => {
  const dune = { tmdbID: 1, kind: "movie" as const };

  it("a new movie replaces the old movie's whole download", () => {
    const library = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, library, undefined, places)).toEqual([{ fileID: 111, deleteID: 11, wholeDownload: true, newFileID: 901 }]);
  });

  it("a loose old movie goes as its file", () => {
    const library = [entry(112, 10, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, library, undefined, places)).toEqual([{ fileID: 112, deleteID: 112, wholeDownload: false, newFileID: 901 }]);
  });

  it("a new episode takes only its old file out of a season pack", () => {
    const library = [entry(281, 28, episode(1, 1)), entry(282, 28, episode(1, 2)), entry(903, 22, episode(1, 1))];
    expect(oldCopies([903], { tmdbID: 77, kind: "tv", season: 1, episode: 1 }, library, undefined, places))
      .toEqual([{ fileID: 281, deleteID: 281, wholeDownload: false, newFileID: 903 }]);
  });

  it("a new season pack replaces the old season download whole", () => {
    const library = [entry(281, 28, episode(1, 1)), entry(282, 28, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))];
    expect(oldCopies([291, 292], { tmdbID: 77, kind: "tv", season: 1 }, library, undefined, places)).toEqual([
      { fileID: 281, deleteID: 28, wholeDownload: true, newFileID: 291 },
      { fileID: 282, deleteID: 28, wholeDownload: true, newFileID: 292 },
    ]);
  });

  it("a pack sent for one episode replaces every episode it brings", () => {
    const library = [entry(281, 28, episode(1, 1)), entry(282, 28, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))];
    expect(oldCopies([291, 292], { tmdbID: 77, kind: "tv", season: 1, episode: 2 }, library, undefined, places).map((c) => c.deleteID)).toEqual([28, 28]);
  });

  it("never the season or show folder: episodes sitting in them go one by one", () => {
    const library = [entry(221, 22, episode(1, 1)), entry(211, 21, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))];
    expect(oldCopies([291, 292], { tmdbID: 77, kind: "tv", season: 1 }, library, undefined, places)).toEqual([
      { fileID: 221, deleteID: 221, wholeDownload: false, newFileID: 291 },
      { fileID: 211, deleteID: 211, wholeDownload: false, newFileID: 292 },
    ]);
  });

  it("a download holding another library video goes file by file", () => {
    const library = [entry(111, 11, movie(1)), entry(113, 11), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, library, undefined, places)).toEqual([{ fileID: 111, deleteID: 111, wholeDownload: false, newFileID: 901 }]);
  });

  it("outside Movies and TV Series, or without the folder tree, only the file goes", () => {
    const library = [entry(411, 41, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, library, undefined, places)).toEqual([{ fileID: 411, deleteID: 411, wholeDownload: false, newFileID: 901 }]);
    const inMovies = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, inMovies)).toEqual([{ fileID: 111, deleteID: 111, wholeDownload: false, newFileID: 901 }]);
  });

  it("a folder to keep never goes whole", () => {
    const library = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, library, undefined, { ...places, keep: [11] })[0]).toMatchObject({ deleteID: 111, wholeDownload: false });
  });

  it("the file playing now is skipped, with the rest of its download", () => {
    const library = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, library, 111, places)).toEqual([]);
    const pack = [entry(281, 28, episode(1, 1)), entry(282, 28, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))];
    expect(oldCopies([291, 292], { tmdbID: 77, kind: "tv", season: 1 }, pack, 282, places)).toEqual([]);
    const loose = [entry(221, 22, episode(1, 1)), entry(222, 22, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))];
    expect(oldCopies([291, 292], { tmdbID: 77, kind: "tv", season: 1 }, loose, 221, places).map((c) => c.fileID)).toEqual([222]);
  });

  it("the new files are never old copies, nor anything else in the new download", () => {
    const library = [entry(901, 90, movie(1)), entry(902, 90, movie(1))];
    expect(oldCopies([901, 902], dune, library, undefined, places)).toEqual([]);
  });

  it("nothing else is touched: another title, another episode, another season", () => {
    const library = [entry(111, 11, movie(2)), entry(281, 28, episode(1, 2)), entry(231, 21, episode(2, 1)), entry(901, 90, movie(1)), entry(903, 22, episode(1, 1))];
    expect(oldCopies([901], dune, library, undefined, places)).toEqual([]);
    expect(oldCopies([903], { tmdbID: 77, kind: "tv", season: 1, episode: 1 }, library, undefined, places)).toEqual([]);
  });

  it("a new file the library matched to something else than the target replaces nothing", () => {
    const library = [entry(111, 11, movie(2)), entry(901, 90, movie(2))];
    expect(oldCopies([901], dune, library, undefined, places)).toEqual([]);
    const episodes = [entry(281, 28, episode(1, 2)), entry(903, 22, episode(1, 2))];
    expect(oldCopies([903], { tmdbID: 77, kind: "tv", season: 1, episode: 1 }, episodes, undefined, places)).toEqual([]);
  });

  it("an old copy matched only likely (not surely) is kept", () => {
    const library = [entry(111, 11, movie(1, 0.7)), entry(901, 90, movie(1))];
    expect(oldCopies([901], dune, library, undefined, places)).toEqual([]);
  });

  it("an unmatched or season-only file is never an old copy", () => {
    const library = [entry(111, 11), entry(281, 28, { tmdbID: 77, kind: "tv", title: "Show", season: 1, confidence: 1 }), entry(903, 22, episode(1, 1))];
    expect(oldCopies([903], { tmdbID: 77, kind: "tv", season: 1, episode: 1 }, library, undefined, places)).toEqual([]);
  });
});

describe("placesFrom", () => {
  it("Movies and TV Series at the top of put.io (any case), and the folders picked in Settings", () => {
    const tree = { parents: { 10: 0, 20: 0, 30: 0, 31: 30 }, names: { 10: "movies", 20: "TV Series", 30: "Mine", 31: "Films" } };
    expect(placesFrom(tree, { moviesFolder: null, tvFolder: null })).toMatchObject({ movieRoots: [10], tvRoots: [20] });
    expect(placesFrom(tree, { moviesFolder: { id: 31, path: "Mine/Films" }, tvFolder: null })).toMatchObject({ movieRoots: [10, 31], tvRoots: [20] });
  });
});

describe("replaceOldVersions", () => {
  const dune: PendingTransfer = { transferID: 500, tmdbID: 1, kind: "movie", title: "Dune", releaseName: "Dune.2160p", addedAt: 0 };
  const done: PutioTransfer = { id: 500, status: "COMPLETED", file_id: 90, save_parent_id: 10 };
  const file = (id: number, name: string, type: string, parent: number): PutioFile => ({ id, name, file_type: type, parent_id: parent });
  const tree: Record<number, PutioFile[]> = {
    90: [file(901, "Dune.2160p.mkv", "VIDEO", 90)],
    11: [file(111, "old.mkv", "VIDEO", 11), file(119, "subs", "FOLDER", 11)],
    119: [],
  };
  const files: Record<number, PutioFile> = { 90: file(90, "Dune.2160p", "FOLDER", 10), 11: file(11, "Dune.1080p", "FOLDER", 10) };

  function rig(overrides: Partial<ReplaceDeps> = {}) {
    let entries = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    const log = { deleted: [] as number[][], carried: [] as [number, number][], forgotten: [] as number[][], toasts: [] as string[], refreshed: 0, sent: 0 };
    const deps: ReplaceDeps = {
      putio: {
        file: async (id: number) => files[id] ?? file(id, `${id}.mkv`, "VIDEO", 0),
        list: async (id: number) => ({ files: tree[id] ?? [] }),
        deleteFiles: async (ids: number[]) => { log.deleted.push(ids); },
      },
      keepOneVersion: () => true,
      entries: () => entries,
      isRefreshing: () => false,
      places: () => places,
      playingFileID: () => undefined,
      carry: (from, to) => { log.carried.push([from, to]); },
      forget: (ids) => { log.forgotten.push(ids); entries = entries.filter((e) => !ids.includes(e.id)); },
      sendPositions: () => { log.sent += 1; },
      refresh: () => { log.refreshed += 1; },
      toast: (m) => { log.toasts.push(m); },
      stillCurrent: () => true,
      ...overrides,
    };
    return { deps, log, setEntries: (e: LibraryEntry[]) => { entries = e; } };
  }

  it("once the new one is ready: carries the watch state, sends the old download to the Trash, says so once", async () => {
    const { deps, log } = rig();
    expect(await replaceOldVersions([{ transfer: done, pending: dune }], deps)).toBe(1);
    expect(log.carried).toEqual([[111, 901]]);
    expect(log.deleted).toEqual([[11]]);
    expect(log.forgotten).toEqual([[111]]);
    expect(log.sent).toBe(1);
    expect(log.toasts).toEqual(["Replaced the old version. It's in put.io's Trash."]);
    expect(versionsReplaced()).toContain(500);
    // Once per transfer.
    expect(await replaceOldVersions([{ transfer: done, pending: dune }], deps)).toBe(0);
    expect(log.deleted).toHaveLength(1);
  });

  it("an extra inside the new download, matched as the movie, is new too, never an old copy", async () => {
    const withExtras = { ...places, parents: { ...places.parents, 95: 90 }, names: { ...places.names, 95: "Featurettes" } };
    const { deps, log, setEntries } = rig({ places: () => withExtras });
    setEntries([entry(111, 11, movie(1)), entry(901, 90, movie(1)), entry(905, 95, movie(1))]);
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([[11]]);
    expect(log.forgotten).toEqual([[111]]);
  });

  it("setting off at that moment: nothing goes, and it isn't done later either", async () => {
    const off = rig({ keepOneVersion: () => false });
    await replaceOldVersions([{ transfer: done, pending: dune }], off.deps);
    expect(off.log.deleted).toEqual([]);
    expect(off.log.carried).toEqual([]);
    const on = rig();
    await replaceOldVersions([{ transfer: done, pending: dune }], on.deps);
    expect(on.log.deleted).toEqual([]);
  });

  it("waits while the library doesn't know the new files: reads it again, deletes nothing", async () => {
    const { deps, log, setEntries } = rig();
    setEntries([entry(111, 11, movie(1))]);
    expect(await replaceOldVersions([{ transfer: done, pending: dune }], deps)).toBe(0);
    expect(log.refreshed).toBe(1);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced()).not.toContain(500);
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.refreshed).toBe(1); // asked once
    setEntries([entry(111, 11, movie(1)), entry(901, 90, movie(1))]);
    expect(await replaceOldVersions([{ transfer: done, pending: dune }], deps)).toBe(1);
    expect(log.deleted).toEqual([[11]]);
  });

  it("waits while the library is being read", async () => {
    const { deps, log } = rig({ isRefreshing: () => true });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced()).not.toContain(500);
  });

  it("a season download waits until its pack is settled", async () => {
    const season: PendingTransfer = { transferID: 600, tmdbID: 77, kind: "tv", title: "Show", season: 1, releaseName: "Show.S01", addedAt: 0 };
    const { deps, log } = rig();
    await replaceOldVersions([{ transfer: { id: 600, status: "COMPLETED", file_id: 29 }, pending: season }], deps);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced()).not.toContain(600);
  });

  it("a folder put.io says holds another video goes file by file", async () => {
    const { deps, log } = rig({
      putio: {
        file: async (id: number) => files[id] ?? file(id, `${id}.mkv`, "VIDEO", 0),
        list: async (id: number) => ({ files: id === 11 ? [...tree[11], file(115, "other.mkv", "VIDEO", 11)] : tree[id] ?? [] }),
        deleteFiles: async (ids: number[]) => { log.deleted.push(ids); },
      },
    });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([[111]]);
  });

  it("errors while deleting are logged and don't stop the rest", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deps, log } = rig({
      putio: {
        file: async (id: number) => files[id] ?? file(id, `${id}.mkv`, "VIDEO", 0),
        list: async (id: number) => ({ files: tree[id] ?? [] }),
        deleteFiles: async () => { throw new Error("put.io down"); },
      },
    });
    expect(await replaceOldVersions([{ transfer: done, pending: dune }], deps)).toBe(0);
    expect(warn).toHaveBeenCalled();
    expect(log.forgotten).toEqual([]);
    expect(log.toasts).toEqual([]);
    expect(versionsReplaced()).toContain(500);
  });

  it("another account by the time it acts: nothing is deleted", async () => {
    const { deps, log } = rig({ stillCurrent: () => false });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
    expect(log.carried).toEqual([]);
  });

  it("downloads that finished before Keep one version existed are left alone", async () => {
    seedReplaced([500]);
    seedReplaced([501]); // only the first seed counts
    const { deps, log } = rig();
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced()).not.toContain(501);
  });
});

afterEach(() => { vi.restoreAllMocks(); });
