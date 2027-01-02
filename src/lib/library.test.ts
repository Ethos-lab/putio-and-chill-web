import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PutioError, type PutioClient, type PutioFile } from "../api/putio";
import { describeVideo, LibraryIndex, type LibraryEntry } from "./library";
import { includesTopLevelFolder, libraryScope, standardScope } from "./libraryScope";
import { PositionSync } from "./positionSync";
import { memoryLocalStorage } from "./testStorage";
import type { WatchLogEntry } from "./profiles/profileFile";

beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

describe("describeVideo", () => {
  it("takes a season pack episode's show and season from its folder", () => {
    expect(describeVideo("E04 - Woe's Hollow.mkv", "Severance.S02.1080p.WEB")).toMatchObject({ title: "Severance", season: 2, episode: 4 });
  });

  it("uses Show/Season N folders", () => {
    expect(describeVideo("04. Woe's Hollow.mkv", "Season 2", "Severance")).toMatchObject({ title: "Severance", season: 2, episode: 4 });
  });

  it("keeps a full name as it is", () => {
    expect(describeVideo("Heat.1995.1080p.BluRay.mkv", "Movies")).toMatchObject({ title: "Heat", year: 1995 });
  });
});

describe("LibraryIndex", () => {
  const file = (id: number, name: string, extra: Partial<PutioFile> = {}): PutioFile => ({ id, name, file_type: "VIDEO", ...extra });
  const tree: Record<number, PutioFile[]> = {
    0: [{ id: 9, name: "TV Series", file_type: "FOLDER" }, file(1, "Heat.1995.1080p.mkv", { start_from: 600, created_at: "2026-10-01", updated_at: "2026-10-03" })],
    9: [{ id: 10, name: "Severance.S02.1080p", file_type: "FOLDER" }, { id: 11, name: "Subs", file_type: "FOLDER" }],
    10: [file(2, "Severance.S02E04.1080p.mkv", { start_from: 1250, created_at: "2026-10-11", updated_at: "2026-10-12" }), file(3, "E05.mkv", { created_at: "2026-10-12" }), file(4, "sample.mkv")],
    11: [file(5, "never-read.mkv")],
  };
  const putio = { list: async (id: number) => ({ files: tree[id] ?? [] }) } as unknown as PutioClient;
  let lookups = 0;
  const search = async (kind: "movie" | "tv", title: string) => {
    lookups++;
    return kind === "tv" ? [{ tmdbID: 95396, title: "Severance", year: 2022 }] : [{ tmdbID: 949, title, year: 1995 }];
  };

  it("finds videos, skips samples and subtitle folders, and matches each name once", async () => {
    lookups = 0;
    const index = new LibraryIndex();
    await index.refresh(putio, search);
    expect(index.entries.map((e) => e.id).sort()).toEqual([1, 2, 3]);
    expect(index.matching(95396, 2).map((e) => e.match?.episode).sort()).toEqual([4, 5]);
    expect(lookups).toBe(2);
    expect(index.continueWatching().map((e) => e.id)).toEqual([2, 1]);
  });

  it("keeps the folders it read, with their names, so a video's download can be found", async () => {
    const index = new LibraryIndex();
    await index.refresh(putio, search);
    expect(index.folderTree.parents[10]).toBe(9);
    expect(index.folderTree.parents[9]).toBe(0);
    expect(index.folderTree.names[10]).toBe("Severance.S02.1080p");
    expect(new LibraryIndex().folderTree.names[9]).toBe("TV Series");
  });

  it("records every episode of a finished season pack for the show it was sent for", async () => {
    const packTree: Record<number, PutioFile[]> = {
      0: [{ id: 9, name: "TV Series", file_type: "FOLDER" }],
      9: [{ id: 10, name: "Severance.S02.1080p", file_type: "FOLDER", parent_id: 9 }],
      10: [file(2, "Severance.S02E04.1080p.mkv", { parent_id: 10 }), file(3, "E05.mkv", { parent_id: 10 })],
    };
    const index = new LibraryIndex();
    await index.refresh({ list: async (id: number) => ({ files: packTree[id] ?? [] }) } as unknown as PutioClient, async () => []);
    expect(index.matching(777)).toHaveLength(0);
    expect(index.recordPack({ id: 10, name: "Severance.S02.1080p" }, { tmdbID: 777, title: "Severance" })).toBe(true);
    expect(index.matching(777, 2).map((e) => e.match?.episode).sort()).toEqual([4, 5]);
    // A choice already made for the folder (a later Fix Match) is never replaced.
    index.fixMatch({ kind: "folder", id: 10, name: "Severance.S02.1080p" }, { tmdbID: 888, mediaType: "tv", title: "Other" });
    expect(index.recordPack({ id: 10, name: "Severance.S02.1080p" }, { tmdbID: 777, title: "Severance" })).toBe(false);
    expect(index.matching(888, 2)).toHaveLength(2);
    expect(index.matching(777)).toHaveLength(0);
  });

  it("uses put.io's length for videos started outside this app", async () => {
    const started = { list: async () => ({ files: [file(1, "Extremely.Wicked.2019.mkv", { start_from: 6000, video_metadata: { duration: 6420.4 } })] }) } as unknown as PutioClient;
    const index = new LibraryIndex();
    await index.refresh(started, search);
    const entry = index.entries[0];
    expect(index.remainingSeconds(entry, 9999)).toBe(420);
    index.noteProgress(1, 6000, 6500);
    expect(index.remainingSeconds(entry)).toBe(500);
  });

  it("shows how much is left from the player's length, else the estimate", async () => {
    const index = new LibraryIndex();
    await index.refresh(putio, search);
    const episode = index.entries.find((e) => e.id === 2)!;
    expect(index.remainingSeconds(episode, 3360)).toBe(2110);
    index.noteProgress(2, 1250, 3300);
    expect(index.remainingSeconds(episode, 3360)).toBe(2050);
    expect(index.watchedFraction(index.entries.find((e) => e.id === 3)!)).toBeUndefined();
  });
});

describe("library scope", () => {
  const folder = (id: number, name: string): PutioFile => ({ id, name, file_type: "FOLDER" });
  const video = (id: number, name: string): PutioFile => ({ id, name, file_type: "VIDEO" });
  const tree: Record<number, PutioFile[]> = {
    0: [video(1, "Loose.Movie.2020.mkv"), { id: 2, name: "notes.txt", file_type: "TEXT" }, folder(10, "MOVIES"), folder(20, " tv series"),
      folder(30, "Downloads"), folder(40, "AMDB"), folder(50, "Media")],
    10: [folder(11, "Dune.2021.1080p")],
    11: [video(111, "Dune.2021.1080p.mkv"), folder(12, "Subs")],
    12: [video(121, "never.read.mkv")],
    20: [folder(21, "Severance")],
    21: [folder(22, "Season 2")],
    22: [video(221, "Severance.S02E04.mkv")],
    30: [video(301, "Other.2019.mkv")],
    40: [folder(41, "TV")],
    41: [video(411, "Old.S01E01.mkv")],
    50: [folder(51, "Films")],
    51: [video(511, "Picked.2022.mkv")],
  };
  const putio = {
    list: async (id: number) => {
      if (!(id in tree)) throw new Error("gone");
      return { files: tree[id] };
    },
  };
  const ids = (found: { file: PutioFile }[]) => found.map((f) => f.file.id).sort((a, b) => a - b);

  it("reads Movies and TV Series at any depth (ignoring case) and loose videos at the top, nothing else", async () => {
    const found = await new LibraryIndex().walk(putio);
    expect(ids(found)).toEqual([1, 111, 221]);
    expect(found.find((f) => f.file.id === 221)).toMatchObject({ folder: "Season 2", grandparent: "Severance" });
  });

  it("also reads folders picked in Settings, wherever they are (a gone one is skipped)", async () => {
    const scope = libraryScope({ moviesFolder: { id: 51, path: "Media/Films" }, tvFolder: { id: 999, path: "Gone/Shows" } });
    expect(ids(await new LibraryIndex().walk(putio, scope))).toEqual([1, 111, 221, 511]);
    const inside = libraryScope({ moviesFolder: { id: 11, path: "Movies/Dune.2021.1080p" }, tvFolder: null });
    expect(ids(await new LibraryIndex().walk(putio, inside))).toEqual([1, 111, 221]);
  });

  it("never reads the profiles folder, even when picked or listed as a top-level folder", () => {
    const scope = libraryScope({ moviesFolder: { id: 61, path: "Putio & Chill Profiles" }, tvFolder: { id: 62, path: "Media/putio & chill profiles" } });
    expect(scope.pickedFolders).toEqual([]);
    const named = { topLevelFolders: ["Putio & Chill Profiles"], pickedFolders: [] };
    expect(includesTopLevelFolder(named, folder(6, "putio & chill PROFILES"))).toBe(false);
  });

  it("matches top-level folders ignoring case only", () => {
    expect(includesTopLevelFolder(standardScope, folder(1, "movies"))).toBe(true);
    expect(includesTopLevelFolder(standardScope, folder(2, "TV SERIES "))).toBe(true);
    expect(includesTopLevelFolder(standardScope, folder(3, "TV"))).toBe(false);
    expect(includesTopLevelFolder(standardScope, folder(4, "Movies 4K"))).toBe(false);
  });

  it("is just the loose videos while Movies and TV Series don't exist", async () => {
    const bare = { list: async (id: number) => ({ files: id === 0 ? [video(1, "Loose.Movie.2020.mkv"), folder(30, "Downloads")] : [video(301, "x.mkv")] }) };
    expect(ids(await new LibraryIndex().walk(bare))).toEqual([1]);
  });

  it("reads put.io again when the cache was made with another scope", async () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [{ id: 301, name: "Other.2019.mkv", startFrom: 0 }], updatedAt: Date.now() }));
    const index = new LibraryIndex();
    expect(index.needsRescan(standardScope)).toBe(true);
    await index.refresh(putio as unknown as PutioClient, async () => [], standardScope);
    expect(index.entries.map((e) => e.id).sort((a, b) => a - b)).toEqual([1, 111, 221]);
    expect(index.needsRescan(standardScope)).toBe(false);
    expect(index.needsRescan(libraryScope({ moviesFolder: { id: 51, path: "Media/Films" }, tvFolder: null }))).toBe(true);
  });
});

describe("watch positions across devices", () => {
  const T = Date.parse("2026-10-19T12:00:00Z");
  const at = (seconds: number) => vi.setSystemTime(T + seconds * 1000);
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); at(0); });
  afterEach(() => vi.useRealTimers());

  const heat: LibraryEntry = { id: 1, name: "Heat.1995.mkv", startFrom: 0, updatedAt: "2026-10-03", match: { tmdbID: 949, kind: "movie", title: "Heat" } };
  const ep4: LibraryEntry = { id: 2, name: "Severance.S02E04.mkv", startFrom: 0, updatedAt: "2026-10-12", match: { tmdbID: 95396, kind: "tv", title: "Severance", season: 2, episode: 4 } };
  const ep5: LibraryEntry = { id: 3, name: "Severance.S02E05.mkv", startFrom: 0, updatedAt: "2026-10-13", match: { tmdbID: 95396, kind: "tv", title: "Severance", season: 2, episode: 5 } };
  /** What another device left in localStorage: the library read an hour ago. */
  const cachedLibrary = (entries: LibraryEntry[] = [heat, ep4, ep5]) =>
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries, updatedAt: T - 3600_000, scope: "standard" }));

  /** put.io's start-from, as the native apps and other browsers leave it; a full read of put.io fails the test. */
  function fakePutio(positions: Record<number, number> = {}) {
    const calls: string[] = [];
    let failures = 0;
    return {
      calls,
      positions,
      failNextSaves: (n: number) => { failures = n; },
      list: async () => { throw new Error("no full refresh expected"); },
      getStartFrom: async (id: number) => {
        calls.push(`get ${id}`);
        if (!(id in positions)) throw new PutioError(404, "File not found");
        return positions[id];
      },
      setStartFrom: async (id: number, seconds: number) => {
        calls.push(`set ${id} ${seconds}`);
        if (failures-- > 0) throw new Error("offline");
        positions[id] = seconds;
      },
      resetStartFrom: async (id: number) => {
        calls.push(`reset ${id}`);
        if (failures-- > 0) throw new Error("offline");
        positions[id] = 0;
      },
    };
  }
  const resume = (index: LibraryIndex, id: number) => index.resumeSeconds(index.entries.find((e) => e.id === id)!);

  it("Keep one version: carries a later position and the watched mark to the new copy, pending for put.io", async () => {
    const newHeat: LibraryEntry = { ...heat, id: 9 };
    cachedLibrary([heat, ep4, newHeat]);
    const index = new LibraryIndex();
    index.noteProgress(1, 1500);
    index.noteWatched(2);
    at(60);
    index.carryWatchState(1, 9);
    index.carryWatchState(2, 9 + 100);
    expect(index.position(9)).toMatchObject({ seconds: 1500, pending: true, watchedAt: T });
    expect(index.isWatched(109)).toBe(true);
    expect(index.watchedAt(109)).toBe(index.watchedAt(2));
    expect(index.pendingPositions()).toContain(9);
    const putio = fakePutio();
    await new PositionSync(index, 0).sendPending(putio);
    expect(putio.positions[9]).toBe(1500);
  });

  it("Make Room: last seen is the latest of the watch position's time and the finish time", () => {
    cachedLibrary();
    const index = new LibraryIndex();
    expect(index.lastSeen(1)).toBeUndefined();
    index.noteProgress(1, 1500);
    expect(index.lastSeen(1)).toBe(T);
    at(60);
    index.noteWatched(2);
    expect(index.lastSeen(2)).toBe(T + 60_000);
    // put.io's position with no watch time of its own (read unchanged) gives none.
    index.notePutioPosition(3, 0, T + 120_000);
    expect(index.lastSeen(3)).toBeUndefined();
  });

  it("Keep one version: a new copy watched after the old one keeps its own state", () => {
    cachedLibrary();
    const index = new LibraryIndex();
    index.noteProgress(1, 1500);
    at(60);
    index.noteProgress(9, 40);
    index.carryWatchState(1, 9);
    expect(index.position(9)?.seconds).toBe(40);
    index.noteWatched(2);
    at(120);
    index.noteProgress(3, 300);
    index.carryWatchState(2, 3); // the new copy was started after the old one was watched: kept as it is
    expect(index.isWatched(3)).toBe(false);
  });

  it("shows a position saved on another device after a foreground check, without reading all of put.io", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    expect(index.continueWatching()).toEqual([]);
    const putio = fakePutio({ 1: 0, 2: 1800, 3: 0 });
    await new PositionSync(index, 0).check(putio);
    expect(resume(index, 2)).toBe(1800);
    expect(index.continueWatching().map((e) => e.id)).toEqual([2]);
    expect(putio.calls.filter((c) => c.startsWith("get")).sort()).toEqual(["get 1", "get 2", "get 3"]);
  });

  it("checks at most 20 started videos, leaving room for the 10 latest changed ones", () => {
    const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}`;
    const started = Array.from({ length: 25 }, (_, i): LibraryEntry => ({ id: 100 + i, name: `s${i}.mkv`, startFrom: 600, updatedAt: day(1) }));
    const fresh = Array.from({ length: 12 }, (_, i): LibraryEntry => ({ id: 200 + i, name: `f${i}.mkv`, startFrom: 0, updatedAt: day(10 + i) }));
    cachedLibrary([...started, ...fresh]);
    const index = new LibraryIndex();
    started.forEach((e, i) => index.notePutioPosition(e.id, 600, T + i * 1000)); // Later ids watched later.
    const ids = index.positionCandidates();
    expect(ids).toHaveLength(30);
    expect(ids.slice(0, 20)).toEqual(started.slice(5).reverse().map((e) => e.id));
    expect(ids.slice(20)).toEqual(fresh.slice(2).reverse().map((e) => e.id));
    expect(index.positionCandidates(12)).toEqual([124, 123, ...fresh.slice(2).reverse().map((e) => e.id)]);
  });

  it("skips a file put.io no longer has (404) and still merges the rest", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    await new PositionSync(index, 0).check(fakePutio({ 1: 900 }));
    expect(index.continueWatching().map((e) => e.id)).toEqual([1]);
  });

  it("keeps a position saved here when a refresh's list has no start_from, and after a reload", async () => {
    const tree: Record<number, PutioFile[]> = { 0: [{ id: 1, name: "Heat.1995.1080p.mkv", file_type: "VIDEO", updated_at: "2026-10-03" }] };
    const putio = { list: async (id: number) => ({ files: tree[id] ?? [] }) } as unknown as PutioClient;
    const search = async () => [{ tmdbID: 949, title: "Heat", year: 1995 }];
    const index = new LibraryIndex();
    await index.refresh(putio, search);
    const saved = index.noteProgress(1, 700, 6000);
    index.markSent(1, saved.at); // put.io took it, but its list doesn't say so.
    at(60);
    await index.refresh(putio, search);
    expect(resume(index, 1)).toBe(700);
    expect(index.continueWatching().map((e) => e.id)).toEqual([1]);
    expect(resume(new LibraryIndex(), 1)).toBe(700);
  });

  it("takes a list's position only when it's newer than what's known here", async () => {
    let startFrom = 1000;
    const putio = { list: async () => ({ files: [{ id: 1, name: "Heat.1995.mkv", file_type: "VIDEO", start_from: startFrom }] }) } as unknown as PutioClient;
    const search = async () => [{ tmdbID: 949, title: "Heat", year: 1995 }];
    const index = new LibraryIndex();
    await index.refresh(putio, search);
    expect(resume(index, 1)).toBe(1000);
    expect(index.position(1)?.watchedAt).toBeUndefined(); // The first read can't tell when it was watched.
    at(10);
    index.noteProgress(1, 1500); // Not yet on put.io: the list's older value loses.
    at(20);
    await index.refresh(putio, search);
    expect(resume(index, 1)).toBe(1500);
    index.markSent(1, T + 10_000);
    at(30);
    startFrom = 2400; // Watched further on another device.
    await index.refresh(putio, search);
    expect(index.position(1)).toMatchObject({ seconds: 2400, source: "putio", watchedAt: T + 30_000 });
  });

  it("newest wins: a pending save here beats an older put.io read; a later read replaces a synced one", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const putio = fakePutio({ 2: 100 });
    putio.failNextSaves(2);
    const sync = new PositionSync(index, 0);
    at(10);
    await sync.save(putio, 2, 300, 3300);
    expect(index.position(2)).toMatchObject({ seconds: 300, pending: true });
    at(20);
    await sync.fetch(putio, 2, 1000); // Still 100 on put.io: our save hasn't reached it.
    expect(resume(index, 2)).toBe(300);
    putio.positions[2] = 300;
    at(30);
    await sync.fetch(putio, 2, 1000); // put.io has it now.
    expect(index.position(2)).toMatchObject({ seconds: 300, pending: false });
    putio.positions[2] = 2000;
    at(40);
    await sync.fetch(putio, 2, 1000); // Watched on another device since.
    expect(index.position(2)).toMatchObject({ seconds: 2000, source: "putio", watchedAt: T + 40_000 });
  });

  it("orders Continue Watching by when it was last watched anywhere, one card per show", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const sync = new PositionSync(index, 0);
    const putio = fakePutio({ 1: 0, 2: 0, 3: 0 });
    await sync.save(putio, 2, 1200, 3300);
    at(10);
    await sync.save(putio, 3, 400, 3300);
    at(20);
    await sync.save(putio, 1, 900, 6000);
    expect(index.continueWatching().map((e) => e.id)).toEqual([1, 3]);
    putio.positions[2] = 1500;
    at(30);
    await sync.check(putio);
    expect(index.continueWatching().map((e) => e.id)).toEqual([2, 1]);
  });

  it("drops a video finished on another device from Continue Watching", async () => {
    cachedLibrary([{ ...heat, startFrom: 900 }, ep4]);
    const index = new LibraryIndex();
    const sync = new PositionSync(index, 0);
    const putio = fakePutio({ 1: 900, 2: 1250 });
    await sync.check(putio);
    expect(index.continueWatching().map((e) => e.id).sort()).toEqual([1, 2]);
    putio.positions[2] = 0;
    at(31);
    await sync.check(putio);
    expect(index.position(2)).toMatchObject({ seconds: 0 });
    expect(index.continueWatching().map((e) => e.id)).toEqual([1]);
  });

  it("resets put.io's position when watched to the end", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const putio = fakePutio({ 2: 1250 });
    await new PositionSync(index, 0).save(putio, 2, 3200, 3300);
    expect(putio.calls).toEqual(["reset 2"]);
    expect(index.position(2)).toMatchObject({ seconds: 0, pending: false });
  });

  it("keeps a save put.io didn't take (after one retry) and sends it at the next check", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const putio = fakePutio({ 2: 100 });
    putio.failNextSaves(2);
    await new PositionSync(index, 0).save(putio, 2, 700, 3300);
    expect(putio.calls).toEqual(["set 2 700", "set 2 700"]);
    // Still waiting after a reload.
    const reloaded = new LibraryIndex();
    expect(reloaded.position(2)).toMatchObject({ seconds: 700, pending: true });
    at(5);
    const sync = new PositionSync(reloaded, 0);
    await sync.check(putio);
    expect(putio.positions[2]).toBe(700);
    expect(putio.calls.indexOf("set 2 700", 2)).toBeLessThan(putio.calls.indexOf("get 2"));
    expect(reloaded.position(2)).toMatchObject({ seconds: 700, pending: false });
    // Within 30 s a check only sends what's waiting.
    putio.calls.length = 0;
    await sync.check(putio);
    expect(putio.calls).toEqual([]);
  });

  const items = (index: LibraryIndex) => index.continueWatchingItems().map((i) => (i.kind === "resume" ? `resume ${i.entry.id}` : `next after ${i.finished.id}`));

  it("marks a video watched at its threshold, resets put.io, and puts the show's next episode up instead", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const putio = fakePutio({ 2: 1250 });
    const sync = new PositionSync(index, 0);
    await sync.save(putio, 2, 2969, 3300); // Just short of the watched point (3300 - 330 = 2970).
    expect(index.isWatched(2)).toBe(false);
    at(10);
    await sync.save(putio, 2, 2970, 3300);
    expect(index.watchedAt(2)).toBe(T + 10_000);
    expect(putio.calls).toEqual(["set 2 2969", "reset 2"]);
    expect(items(index)).toEqual(["next after 2"]);
    expect(index.continueWatching()).toEqual([]);
    expect(index.watchedFraction(index.entries.find((e) => e.id === 2)!)).toBe(1);
    // Kept after a reload; another account never sees it.
    expect(new LibraryIndex().isWatched(2)).toBe(true);
    index.clear();
    expect(new LibraryIndex().isWatched(2)).toBe(false);
  });

  it("marks it watched when the next episode is played, wherever the position was", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const putio = fakePutio({ 2: 0 });
    await new PositionSync(index, 0).finish(putio, 2, 3300);
    expect(index.isWatched(2)).toBe(true);
    expect(putio.calls).toEqual(["reset 2"]);
  });

  it("a rewatch here (a started position saved later) takes the mark away", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const putio = fakePutio({ 2: 0 });
    const sync = new PositionSync(index, 0);
    await sync.finish(putio, 2, 3300);
    at(10);
    await sync.save(putio, 2, 12, 3300); // Opened again, a few seconds in: still watched.
    expect(index.isWatched(2)).toBe(true);
    at(20);
    await sync.save(putio, 2, 600, 3300);
    expect(index.isWatched(2)).toBe(false);
    expect(items(index)).toEqual(["resume 2"]);
  });

  it("put.io's 0 after the mark keeps it watched; a later position from put.io brings it back as a resume", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const putio = fakePutio({ 2: 1250 });
    const sync = new PositionSync(index, 0);
    at(10);
    await sync.finish(putio, 2, 3300);
    index.notePutioPosition(2, 1250, T + 5_000); // A read that began before the mark.
    expect(index.isWatched(2)).toBe(true);
    at(40);
    await sync.check(putio);
    expect(putio.positions[2]).toBe(0);
    expect(index.isWatched(2)).toBe(true);
    putio.positions[2] = 900; // Rewatched on another device.
    at(80);
    await sync.check(putio);
    expect(index.isWatched(2)).toBe(false);
    expect(resume(index, 2)).toBe(900);
    expect(items(index)).toEqual(["resume 2"]);
  });

  it("put.io's 0 replacing a started position means it was finished elsewhere: watched at the read", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const sync = new PositionSync(index, 0);
    const putio = fakePutio({ 2: 1250, 3: 0 });
    await sync.check(putio);
    putio.positions[2] = 0;
    at(31);
    await sync.check(putio);
    expect(index.watchedAt(2)).toBe(T + 31_000);
    expect(index.isWatched(3)).toBe(false); // Never started: 0 says nothing.
  });

  it("orders resume and Up Next cards by when they were watched, one per show, by its latest activity", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    const sync = new PositionSync(index, 0);
    const putio = fakePutio({ 1: 0, 2: 0, 3: 0 });
    await sync.save(putio, 3, 400, 3300); // E5 started…
    at(10);
    await sync.finish(putio, 2, 3300); // …then E4 finished: Up Next replaces E5's card.
    expect(items(index)).toEqual(["next after 2"]);
    at(20);
    await sync.save(putio, 1, 900, 6000);
    expect(items(index)).toEqual(["resume 1", "next after 2"]);
    at(30);
    await sync.save(putio, 3, 500, 3300); // Back to E5: its resume card is the show's again.
    expect(items(index)).toEqual(["resume 3", "resume 1"]);
    at(40);
    await sync.finish(putio, 1, 6000); // A finished movie leaves.
    expect(items(index)).toEqual(["resume 3"]);
  });

  it("a finished special doesn't make an Up Next card; the show's last regular episode does", async () => {
    const special: LibraryEntry = { ...ep4, id: 9, match: { ...ep4.match!, season: 0, episode: 1 } };
    cachedLibrary([heat, ep4, special]);
    const index = new LibraryIndex();
    const sync = new PositionSync(index, 0);
    const putio = fakePutio({});
    await sync.finish(putio, 2, 3300);
    at(10);
    await sync.finish(putio, 9, 3300);
    expect(items(index)).toEqual(["next after 2"]);
  });

  it("reads put.io's positions of watched videos too (a rewatch elsewhere)", async () => {
    cachedLibrary();
    const index = new LibraryIndex();
    await new PositionSync(index, 0).finish(fakePutio({}), 1, 6000);
    expect(index.positionCandidates(11)[0]).toBe(1);
  });

  it("brings over positions an older build kept in the library cache", () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat], updatedAt: T - 1000, progress: { 1: 640 } }));
    expect(new LibraryIndex().position(1)).toEqual({ seconds: 640, at: T - 1000, source: "device", pending: false });
  });
});

describe("seen per title, other devices' plays, files gone, and only main follows put.io", () => {
  const T = Date.parse("2027-01-15T08:00:00Z");
  const DAY = 86_400_000;
  const at = (ms: number) => vi.setSystemTime(T + ms);
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); at(0); });
  afterEach(() => vi.useRealTimers());

  const heat = (id: number): LibraryEntry => ({ id, name: `Heat.${id}.mkv`, startFrom: 0, match: { tmdbID: 949, kind: "movie", title: "Heat" } });
  const ep = (id: number, episode: number): LibraryEntry => ({ id, name: `Breaking.Bad.S01E0${episode}.mkv`, startFrom: 0, match: { tmdbID: 1396, kind: "tv", title: "Breaking Bad", season: 1, episode } });
  const withLibrary = (entries: LibraryEntry[]) => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries, updatedAt: T, scope: "standard" }));
    return new LibraryIndex();
  };
  const gone = () => JSON.parse(localStorage.getItem("pc.goneFiles.v1") ?? "null") as { missingSince: Record<string, number>; gone: number[] } | null;
  const logged = (fileID: number, extra: Partial<WatchLogEntry> = {}): WatchLogEntry =>
    ({ fileID, name: "Breaking.Bad.S01E02.mkv", tmdbID: 1396, kind: "tv", season: 1, episode: 2, title: "Breaking Bad", seconds: 0, at: T, device: "iPhone", watched: true, ...extra });
  /** put.io's file lookup: 404 for `missing`, there otherwise; records what was asked. */
  const fileLookups = (missing: number[]) => {
    const asked: number[] = [];
    return {
      asked,
      file: async (id: number) => {
        asked.push(id);
        if (missing.includes(id)) throw new PutioError(404, "File not found");
        return { id, name: "x.mkv", file_type: "VIDEO" } as PutioFile;
      },
    };
  };

  it("another copy of a watched movie is watched, until it's played again (30 s or more) after the mark", () => {
    const index = withLibrary([heat(1), heat(2)]);
    index.noteWatched(1);
    expect(index.isWatched(2)).toBe(true);
    expect(index.isFileWatched(2)).toBe(false);
    at(60_000);
    index.noteProgress(2, 10);
    expect(index.isWatched(2)).toBe(true);
    at(120_000);
    index.noteProgress(2, 40);
    expect(index.isWatched(2)).toBe(false);
    expect(index.titleMarks()["m:949"]).toEqual({ watched: false, at: T + 120_000 });
  });

  it("a rewatch of the watched file marks its title unwatched at the play's time; the same millisecond too", () => {
    const index = withLibrary([heat(1)]);
    index.noteWatched(1);
    expect(index.titleMarks()["m:949"]).toEqual({ watched: true, at: T });
    index.noteProgress(1, 40);
    expect(index.titleMarks()["m:949"]).toEqual({ watched: false, at: T });
    at(60_000);
    index.noteWatched(1);
    at(120_000);
    index.noteProgress(1, 40);
    expect(index.titleMarks()["m:949"]).toEqual({ watched: false, at: T + 120_000 });
  });

  it("a season's watched episodes include one whose file is gone but whose mark is watched", () => {
    const index = withLibrary([ep(1, 1), ep(2, 2), ep(3, 3)]);
    index.noteWatched(1);
    index.noteWatched(2);
    index.forget([2]);
    expect(index.hasWatchedMark({ tmdbID: 1396, kind: "tv", season: 1, episode: 2 })).toBe(true);
    expect(index.hasWatchedMark({ tmdbID: 1396, kind: "tv", season: 1, episode: 3 })).toBe(false);
    expect([...index.watchedEpisodes(1396, 1)].sort()).toEqual([1, 2]);
  });

  it("other devices' plays: a watched one marks its title, a newer position wins, a long-gone file's play is ignored", async () => {
    const index = withLibrary([heat(1)]);
    index.noteOtherDevices([logged(9)]);
    expect(index.hasWatchedMark({ tmdbID: 1396, kind: "tv", season: 1, episode: 2 })).toBe(true);
    expect(index.watchLog().map((e) => e.fileID)).toEqual([9]);

    index.noteProgress(1, 300); // at T
    index.noteOtherDevices([logged(1, { seconds: 900, at: T + 60_000, watched: false, name: "Heat.1.mkv", tmdbID: 949, kind: "movie" })]);
    expect(index.position(1)).toMatchObject({ seconds: 900, source: "otherDevice", watchedAt: T + 60_000 });
    index.noteOtherDevices([logged(1, { seconds: 100, at: T - 60_000, watched: false })]);
    expect(index.position(1)?.seconds).toBe(900);

    // File 5: a position here, gone from put.io for over 30 days.
    index.noteProgress(5, 700);
    index.markSent(5, T);
    await index.confirmGone(fileLookups([5]));
    at(31 * DAY);
    index.pruneLongGone();
    expect(index.position(5)).toBeUndefined();
    index.noteOtherDevices([logged(5, { seconds: 700, at: T + 31 * DAY - 1000, watched: false })]);
    expect(index.position(5)).toBeUndefined();
  });

  it("a peek from another device at a file watched with no position changes nothing", () => {
    localStorage.setItem("pc.watched.v1", JSON.stringify({ 1: T }));
    const index = withLibrary([heat(1)]);
    at(60_000);
    index.noteOtherDevices([logged(1, { seconds: 10, at: T + 60_000, watched: false, name: "Heat.1.mkv", tmdbID: 949, kind: "movie" })]);
    expect(index.position(1)).toBeUndefined();
    expect(index.isFileWatched(1)).toBe(true);
  });

  it("a profile copy's positions merge like another device's; its marks by title", () => {
    const index = withLibrary([ep(1, 2), ep(2, 2)]);
    index.noteWatched(1);
    at(2 * DAY);
    index.noteProgress(1, 600); // A rewatch.
    index.noteProfileCopy({
      positions: { 2: { seconds: 0, at: T + DAY, source: "otherDevice", pending: false, finishedAt: T + DAY } },
      hiddenCards: { 2: 3 },
      seen: { "e:1396:1:2": { watched: true, at: T + DAY } },
    });
    expect(index.titleMarks()["e:1396:1:2"]).toEqual({ watched: false, at: T + 2 * DAY });
    expect(index.isFileWatched(2)).toBe(true);
    expect(index.exportWatchState().hiddenCards).toEqual({ 2: 3 });
    index.noteProfileCopy({ positions: {}, hiddenCards: {}, seen: { "e:1396:1:2": { watched: true, at: T + 3 * DAY } } });
    expect(index.titleMarks()["e:1396:1:2"]).toEqual({ watched: true, at: T + 3 * DAY });
  });

  const unwatchedLog = (fileID: number, when: number): WatchLogEntry => {
    const entry = logged(fileID, { at: when, unwatched: true });
    delete entry.watched;
    return entry;
  };

  it("Mark as Unwatched on another device, through its watch log: the title and every copy here", () => {
    const index = withLibrary([ep(1, 2), ep(2, 2), ep(3, 3)]);
    index.noteWatched(1);
    index.noteWatched(3);
    at(10_000);
    index.noteWatched(2);
    const log = [unwatchedLog(1, T + DAY), logged(2, { at: T + 10_000 })];
    index.noteOtherDevices(log);
    expect([index.isWatched(1), index.isWatched(2)]).toEqual([false, false]);
    expect(index.titleMarks()["e:1396:1:2"]).toEqual({ watched: false, at: T + DAY });
    expect([...index.watchedEpisodes(1396, 1)]).toEqual([3]);
    // Read again: nothing changes.
    const before = JSON.stringify(index.exportWatchState());
    index.noteOtherDevices(log);
    expect(JSON.stringify(index.exportWatchState())).toBe(before);
    // Watched again later, anywhere: watched.
    index.noteOtherDevices([logged(2, { at: T + 2 * DAY })]);
    expect(index.isWatched(2)).toBe(true);
    expect(index.titleMarks()["e:1396:1:2"]).toEqual({ watched: true, at: T + 2 * DAY });
  });

  it("Mark as Unwatched on another device, through its profile copy: a cleared position with its title's mark", () => {
    const index = withLibrary([ep(1, 2), ep(2, 2)]);
    index.noteWatched(1);
    index.noteProgress(2, 600);
    index.noteProfileCopy({
      positions: { 1: { seconds: 0, at: T + DAY, source: "device", watchedAt: T, pending: false } },
      hiddenCards: {},
      seen: { "e:1396:1:2": { watched: false, at: T + DAY } },
    });
    expect([index.isWatched(1), index.isWatched(2)]).toEqual([false, false]);
    expect(index.position(2)).toEqual({ seconds: 0, at: T + DAY, source: "otherDevice", watchedAt: T, pending: false });
    expect(index.titleMarks()["e:1396:1:2"]).toEqual({ watched: false, at: T + DAY });
  });

  it("a plain 0 from another device is no unwatch, and a video played since one keeps its place", () => {
    const index = withLibrary([ep(1, 2), ep(2, 2)]);
    index.noteWatched(1);
    index.noteProfileCopy({ positions: { 1: { seconds: 0, at: T + 60_000, source: "otherDevice", pending: false } }, hiddenCards: {}, seen: {} });
    expect(index.isWatched(1)).toBe(true);
    at(2 * DAY);
    index.noteProgress(2, 600);
    index.noteOtherDevices([unwatchedLog(1, T + DAY)]);
    expect(index.isWatched(1)).toBe(false);
    expect(index.position(2)?.seconds).toBe(600);
  });

  it("put.io read between the unwatch and the profile: its reset position doesn't keep the video watched", () => {
    const index = withLibrary([ep(1, 2), ep(3, 3)]);
    index.noteWatched(1); // Watched here…
    index.noteProgress(3, 600); // …and another one started.
    index.markSent(1, T);
    index.markSent(3, T);
    at(2 * DAY);
    // Both finished and marked unwatched on the iPhone a day later. put.io says 0 for both; the second looks finished.
    index.notePutioPosition(1, 0, T + 2 * DAY);
    index.notePutioPosition(3, 0, T + 2 * DAY);
    expect([index.isWatched(1), index.isWatched(3)]).toEqual([true, true]);
    index.noteOtherDevices([unwatchedLog(1, T + DAY), { ...unwatchedLog(3, T + DAY), episode: 3 }]);
    expect([index.isWatched(1), index.isWatched(3)]).toEqual([false, false]);
    expect(index.titleMarks()["e:1396:1:3"]).toEqual({ watched: false, at: T + DAY });
    index.notePutioPosition(3, 0, T + 3 * DAY);
    expect(index.isWatched(3)).toBe(false);
  });

  it("a card removed from Continue Watching stays out until the title is played again", () => {
    const index = withLibrary([heat(1), ep(2, 2)]);
    const cards = () => index.continueWatchingItems().map((i) => (i.kind === "resume" ? `resume ${i.entry.id}` : `next after ${i.finished.id}`));
    index.noteProgress(1, 600);
    at(10_000);
    index.noteWatched(2);
    expect(cards()).toEqual(["next after 2", "resume 1"]);
    // What native writes: the position the card showed, or -1 for an episode watched to the end.
    index.noteProfileCopy({ positions: {}, hiddenCards: { 1: 600, 2: -1 }, seen: {} });
    expect(cards()).toEqual([]);
    expect(index.continueWatching()).toEqual([]);
    at(20_000);
    index.noteProgress(1, 700);
    at(30_000);
    index.noteProgress(2, 300);
    expect(cards()).toEqual(["resume 2", "resume 1"]);
  });

  it("a removed title doesn't come back as another of its copies or episodes", () => {
    const index = withLibrary([heat(1), heat(2), ep(3, 2), ep(4, 3)]);
    index.noteProgress(1, 300);
    index.noteProgress(3, 300);
    at(10_000);
    index.noteProgress(2, 600);
    index.noteProgress(4, 900);
    index.noteProfileCopy({ positions: {}, hiddenCards: { 2: 600, 4: 900 }, seen: {} });
    expect(index.continueWatching()).toEqual([]);
    // Another episode played: the show is back.
    at(20_000);
    index.noteProgress(3, 400);
    expect(index.continueWatching().map((e) => e.id)).toEqual([3]);
  });

  it("confirmGone: a 404 starts the clock, 30 days on the position goes (unless pending), a file still there stops it", async () => {
    const index = withLibrary([heat(1)]);
    index.adoptWatchState({ positions: {
      5: { seconds: 700, at: T, source: "otherDevice", pending: false },
      6: { seconds: 800, at: T, source: "device", pending: true },
      7: { seconds: 900, at: T, source: "otherDevice", pending: false },
    }, hiddenCards: { 5: 1 }, log: [], seen: {} }, true);
    const putio = fileLookups([5, 6]);
    expect(await index.confirmGone(putio)).toBe(true);
    expect(putio.asked.sort()).toEqual([5, 6, 7]);
    expect(gone()?.missingSince).toEqual({ 5: T, 6: T });
    expect(index.longGone(T + 29 * DAY)).toEqual(new Set());
    expect(index.longGone(T + 31 * DAY)).toEqual(new Set([5, 6]));
    index.pruneLongGone(T + 31 * DAY);
    expect(index.position(5)).toBeUndefined();
    expect(index.exportWatchState().hiddenCards).toEqual({});
    expect(index.position(6)?.seconds).toBe(800); // Not sent to put.io yet: kept.
    expect(index.position(7)?.seconds).toBe(900);
    // Back from put.io's trash: there after all.
    at(2 * DAY);
    const back = fileLookups([]);
    expect(await index.confirmGone(back)).toBe(true);
    expect(back.asked.sort()).toEqual([6, 7]); // Nothing of 5 is held any more.
    expect(gone()?.missingSince).toEqual({ 5: T });
    expect(index.longGone(T + 40 * DAY)).toEqual(new Set([5]));
  });

  it("confirmGone asks put.io about 12 files at most per update, each at most once a day; errors start no clock", async () => {
    const positions = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [100 + i, { seconds: 700, at: T, source: "otherDevice" as const, pending: false }]));
    const index = withLibrary([]);
    index.adoptWatchState({ positions, hiddenCards: {}, log: [], seen: {} }, false);
    const failing = { asked: [] as number[], file: async (id: number): Promise<PutioFile> => { failing.asked.push(id); throw new Error("offline"); } };
    expect(await index.confirmGone(failing)).toBe(false);
    expect(failing.asked).toHaveLength(12);
    expect(gone()?.missingSince ?? {}).toEqual({});
    const putio = fileLookups(Array.from({ length: 13 }, (_, i) => 100 + i));
    await index.confirmGone(putio);
    expect(putio.asked).toHaveLength(12);
    at(60_000);
    await index.confirmGone(putio);
    expect(putio.asked).toHaveLength(13);
    at(120_000);
    await index.confirmGone(putio);
    expect(putio.asked).toHaveLength(13); // Asked today already.
    expect(Object.keys(gone()?.missingSince ?? {})).toHaveLength(13);
    at(DAY + 60_000);
    await index.confirmGone(putio);
    expect(putio.asked).toHaveLength(25);
  });

  it("a file deleted here starts its clock at once", () => {
    const index = withLibrary([heat(7)]);
    index.noteProgress(7, 700);
    at(5000);
    index.forget([7]);
    expect(gone()?.missingSince).toEqual({ 7: T + 5000 });
    expect(index.longGone(T + 5000 + 30 * DAY)).toEqual(new Set([7]));
  });

  it("a refresh no longer drops a 61-day-old position of a file missing from the library", async () => {
    const putio = { list: async () => ({ files: [{ id: 1, name: "Heat.1995.mkv", file_type: "VIDEO" }] }) } as unknown as PutioClient;
    const search = async () => [{ tmdbID: 949, title: "Heat", year: 1995 }];
    const index = new LibraryIndex();
    index.noteProgress(8, 700);
    index.markSent(8, T);
    index.noteWatched(9);
    index.markSent(9, T);
    at(61 * DAY);
    await index.refresh(putio, search);
    expect(index.position(8)?.seconds).toBe(700);
    expect(index.isFileWatched(9)).toBe(true);
  });

  it("another profile doesn't follow put.io: no list positions, nothing pending, no put.io calls", async () => {
    const putio = { list: async () => ({ files: [{ id: 1, name: "Heat.1995.mkv", file_type: "VIDEO", start_from: 300 }] }) } as unknown as PutioClient;
    const search = async () => [{ tmdbID: 949, title: "Heat", year: 1995 }];
    const index = new LibraryIndex();
    index.adoptWatchState({ positions: {}, hiddenCards: {}, log: [], seen: {} }, false);
    expect(index.followsSharedWatchState).toBe(false);
    expect(new LibraryIndex().followsSharedWatchState).toBe(false); // Remembered.
    await index.refresh(putio, search);
    expect(index.position(1)).toBeUndefined();
    expect(index.resumeSeconds(index.entries[0])).toBe(0);
    index.noteProgress(1, 400);
    expect(index.resumeSeconds(index.entries[0])).toBe(400);
    expect(index.pendingPositions()).toEqual([]);
    const calls: string[] = [];
    const stub = {
      getStartFrom: async (id: number) => { calls.push(`get ${id}`); return 0; },
      setStartFrom: async (id: number) => { calls.push(`set ${id}`); },
      resetStartFrom: async (id: number) => { calls.push(`reset ${id}`); },
    };
    const sync = new PositionSync(index, 0);
    await sync.check(stub);
    await sync.save(stub, 1, 500, 6000);
    await sync.fetch(stub, 1, 1000);
    expect(calls).toEqual([]);
    expect(index.position(1)?.seconds).toBe(500);
  });

  it("exports the watched mark as finishedAt and takes it back", () => {
    const index = withLibrary([heat(1), ep(2, 2)]);
    index.noteWatched(1);
    index.noteProgress(2, 600);
    index.notePlay(2, 600, 3000, false);
    const state = index.exportWatchState();
    expect(state.positions["1"]).toMatchObject({ seconds: 0, finishedAt: T, pending: true });
    expect(state.positions["2"].finishedAt).toBeUndefined();
    expect(state.seen).toEqual({ "m:949": { watched: true, at: T } });
    expect(state.log).toEqual([{ fileID: 2, name: "Breaking.Bad.S01E02.mkv", tmdbID: 1396, kind: "tv", season: 1, episode: 2, title: "Breaking Bad", seconds: 600, duration: 3000, at: T, device: "Web" }]);

    const other = withLibrary([heat(1), ep(2, 2)]);
    other.adoptWatchState({ positions: {}, hiddenCards: {}, log: [], seen: {} }, false);
    expect(other.isWatched(1)).toBe(false);
    other.adoptWatchState(state, true);
    expect(other.isFileWatched(1)).toBe(true);
    expect(other.watchedAt(1)).toBe(T);
    expect(other.resumeSeconds(other.entries[1])).toBe(600);
    expect(other.exportWatchState()).toEqual(state);
  });

  it("a profile file from before marks: its watched files mark their titles when adopted", () => {
    const index = withLibrary([ep(1, 2)]);
    index.adoptWatchState({ positions: { 1: { seconds: 0, at: T, source: "otherDevice", pending: false, finishedAt: T + 5 } }, hiddenCards: {}, log: [], seen: {} }, false);
    expect(index.titleMarks()).toEqual({ "e:1396:1:2": { watched: true, at: T + 5 } });
  });

  it("a play's log entry: watched at the end, a peek at a watched file isn't logged", () => {
    const index = withLibrary([heat(1)]);
    index.notePlay(1, 2000, 6000.7, true);
    expect(index.watchLog()).toEqual([{ fileID: 1, name: "Heat.1.mkv", tmdbID: 949, kind: "movie", title: "Heat", seconds: 0, duration: 6000, at: T, device: "Web", watched: true }]);
    index.noteWatched(1);
    at(1000);
    index.notePlay(1, 10, 6000, false);
    expect(index.watchLog()[0].at).toBe(T);
  });

  it("recordTitleMarks: finished files mark their titles after an update", () => {
    localStorage.setItem("pc.watched.v1", JSON.stringify({ 2: T + 7 }));
    const index = withLibrary([ep(2, 2)]);
    expect(index.titleMarks()).toEqual({});
    index.recordTitleMarks();
    expect(index.titleMarks()).toEqual({ "e:1396:1:2": { watched: true, at: T + 7 } });
  });

  it("signing out forgets the marks, the log, the gone files and the cards", async () => {
    const index = withLibrary([heat(1)]);
    index.noteWatched(1);
    index.noteOtherDevices([logged(9)]);
    index.noteProgress(5, 700);
    await index.confirmGone(fileLookups([5]));
    index.adoptWatchState({ ...index.exportWatchState(), hiddenCards: { 5: 1 } }, false);
    index.clear();
    for (const key of ["pc.titleMarks.v1", "pc.watchLog.v1", "pc.goneFiles.v1", "pc.hiddenCards.v1"]) {
      expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual(key === "pc.goneFiles.v1" ? { missingSince: {}, gone: [] } : key === "pc.watchLog.v1" ? [] : {});
    }
    expect(index.followsSharedWatchState).toBe(true);
    expect(index.titleMarks()).toEqual({});
    expect(index.watchLog()).toEqual([]);
  });

  it("a held history stays out of put.io, its saves pending for whoever takes them, across reloads", async () => {
    const calls: string[] = [];
    const stub = {
      getStartFrom: async (id: number) => { calls.push(`get ${id}`); return 0; },
      setStartFrom: async (id: number) => { calls.push(`set ${id}`); },
      resetStartFrom: async (id: number) => { calls.push(`reset ${id}`); },
    };
    const index = withLibrary([heat(1)]);
    index.holdSharedWatchState(true);
    expect(index.followsSharedWatchState).toBe(false);
    const sync = new PositionSync(index, 0);
    await sync.save(stub, 1, 500, 6000);
    await sync.fetch(stub, 1, 1000);
    expect(calls).toEqual([]);
    expect(index.position(1)?.pending).toBe(true);
    expect(index.pendingPositions()).toEqual([]);
    const reloaded = new LibraryIndex();
    expect(reloaded.followsSharedWatchState).toBe(false);
    // The main profile takes it: what waited is sent.
    reloaded.holdSharedWatchState(false);
    expect(reloaded.pendingPositions()).toEqual([1]);
    await new PositionSync(reloaded, 0).sendPending(stub);
    expect(calls).toEqual(["set 1"]);
    expect(new LibraryIndex().followsSharedWatchState).toBe(true);
    // Applying a profile ends a hold.
    index.holdSharedWatchState(true);
    index.adoptWatchState({ positions: {}, hiddenCards: {}, log: [], seen: {} }, true);
    expect(index.followsSharedWatchState).toBe(true);
    expect(new LibraryIndex().followsSharedWatchState).toBe(true);
  });

  it("marksWithoutPosition: watched marks kept from before positions carried them", () => {
    localStorage.setItem("pc.watched.v1", JSON.stringify({ 2: T, 3: T }));
    localStorage.setItem("pc.positions.v1", JSON.stringify({ 3: { seconds: 0, at: T, source: "device", pending: false } }));
    const index = withLibrary([heat(2), heat(3)]);
    expect([...index.marksWithoutPosition()]).toEqual([2]);
    expect(index.exportWatchState().positions["2"]).toMatchObject({ source: "device", finishedAt: T });
  });
});

describe("Seen it", () => {
  const t0 = 1_800_000_000_000;
  it("marks a movie or a whole show watched, kept and exported for the profile", () => {
    memoryLocalStorage();
    const lib = new LibraryIndex();
    lib.markTitleSeen("t:95396", t0);
    lib.markTitleSeen("m:949", t0 + 1);
    expect(lib.titleMarks()).toMatchObject({ "t:95396": { watched: true, at: t0 }, "m:949": { watched: true, at: t0 + 1 } });
    expect(lib.exportWatchState().seen["t:95396"]).toEqual({ watched: true, at: t0 });
    expect(JSON.parse(localStorage.getItem("pc.titleMarks.v1")!)["t:95396"]).toEqual({ watched: true, at: t0 });
  });

  it("ignores anything but a movie or a show", () => {
    memoryLocalStorage();
    const lib = new LibraryIndex();
    lib.markTitleSeen("e:1396:1:2", t0);
    lib.markTitleSeen("nonsense", t0);
    expect(Object.keys(lib.titleMarks())).toEqual([]);
  });
});
