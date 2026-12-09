import { describe, expect, it } from "vitest";
import type { PendingTransfer } from "./smartGet";
import { coverageOf, isPack, oldCopies, placesFrom, transfersToCancel } from "./versionReplacer";
import { entry, episode, folderNames, movie, places } from "./versionReplacer.fixture";

/** A download the app follows; its release name says whether it's one episode or the season. */
const running = (transferID: number, kind: "movie" | "tv", tmdbID: number, season?: number, episode?: number, extra: Partial<PendingTransfer> = {}): PendingTransfer =>
  ({ transferID, tmdbID, kind, title: "T", season, episode, releaseName: kind === "movie" ? "T.2024.1080p" : episode !== undefined ? `T.S0${season}E0${episode}.1080p` : `T.S0${season}.1080p`, addedAt: 0, ...extra });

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
  it("a pack sent for an episode (the season offer) is a season download: another E2 cancels nothing", () => {
    const pack = running(8, "tv", 9, 2, 2, { releaseName: "T.S02.1080p", pack: true });
    expect(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2, episode: 2 }, [pack])).toEqual([]);
  });
  it("a season Get cancels that pack", () => {
    const pack = running(8, "tv", 9, 2, 2, { releaseName: "T.S02.1080p", pack: true });
    expect(ids(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2 }, [pack]))).toEqual([8]);
  });
  it("an older record whose name has neither tag (\"Show - 203\", a date) isn't a pack: only its own episode is covered", () => {
    const tagless = running(8, "tv", 9, 2, 2, { releaseName: "Show - 202 [1080p]" });
    const dated = running(10, "tv", 9, 2, 2, { releaseName: "Show.2024.03.15.1080p.WEB" });
    expect(isPack(tagless)).toBe(false);
    expect(isPack(dated)).toBe(false);
    expect(ids(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2, episode: 2 }, [tagless, dated]))).toEqual([8, 10]);
    expect(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2, episode: 3 }, [tagless, dated])).toEqual([]);
  });

  it("an older record without `pack` is one when its release names a season and no episode", () => {
    const old = running(8, "tv", 9, 2, 2, { releaseName: "T.S02.1080p.WEB" });
    expect(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2, episode: 2 }, [old])).toEqual([]);
    expect(ids(transfersToCancel({ tmdbID: 9, kind: "tv", season: 2, episode: 2 }, [running(9, "tv", 9, 2, 2)]))).toEqual([9]);
  });
});

describe("isPack / coverageOf", () => {
  it("a pack covers its season, whatever episode it was sent for", () => {
    const pack = running(1, "tv", 9, 2, 2, { pack: true, releaseName: "T.S02E02.1080p" });
    expect(isPack(pack)).toBe(true);
    expect(coverageOf(pack)).toEqual({ tmdbID: 9, kind: "tv", season: 2, episode: undefined });
    expect(coverageOf(running(2, "tv", 9, 2, 2))).toEqual({ tmdbID: 9, kind: "tv", season: 2, episode: 2 });
    expect(isPack(running(3, "tv", 9, 2, 2, { pack: false, releaseName: "T.S02.1080p" }))).toBe(false);
    expect(isPack(running(4, "movie", 9))).toBe(false);
  });
});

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

  it("a pack sent for one episode replaces every episode it brings (its coverage is the season)", () => {
    const library = [entry(281, 28, episode(1, 1)), entry(282, 28, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))];
    const pack = running(600, "tv", 77, 1, 2, { pack: true });
    expect(oldCopies([291, 292], coverageOf(pack), library, undefined, places).map((c) => c.deleteID)).toEqual([28, 28]);
  });

  it("an episode download bringing several files replaces only that episode", () => {
    const library = [entry(281, 28, episode(1, 1)), entry(282, 28, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))];
    expect(oldCopies([291, 292], { tmdbID: 77, kind: "tv", season: 1, episode: 2 }, library, undefined, places))
      .toEqual([{ fileID: 282, deleteID: 282, wholeDownload: false, newFileID: 292 }]);
  });

  it("nothing in a newer or running download is an old copy, and its folder never goes whole", () => {
    const library = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([111], { tmdbID: 1, kind: "movie" }, library, undefined, { ...places, newer: [90] })).toEqual([]);
    expect(oldCopies([111], { tmdbID: 1, kind: "movie" }, library, undefined, { ...places, newer: [901] })).toEqual([]);
  });

  it("a folder without a known name on the way: only the file goes", () => {
    const library = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    const names = { ...folderNames } as Record<number, string>;
    delete names[11];
    expect(oldCopies([901], { tmdbID: 1, kind: "movie" }, library, undefined, { ...places, names })[0]).toMatchObject({ deleteID: 111, wholeDownload: false });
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
  it("a cache without folder names has no roots, not even a picked one: files go one by one", () => {
    const tree = { parents: { 10: 0, 11: 10 }, names: {} };
    const picked = placesFrom(tree, { moviesFolder: { id: 10, path: "Movies" }, tvFolder: null });
    expect(picked).toMatchObject({ movieRoots: [], tvRoots: [] });
    const library = [entry(111, 11, movie(1)), entry(901, 90, movie(1))];
    expect(oldCopies([901], { tmdbID: 1, kind: "movie" }, library, undefined, picked)[0]).toMatchObject({ deleteID: 111, wholeDownload: false });
  });
});

