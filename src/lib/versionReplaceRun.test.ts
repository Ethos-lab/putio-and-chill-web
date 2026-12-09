import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PutioFile, PutioTransfer } from "../api/putio";
import type { LibraryEntry } from "./library";
import type { PendingTransfer } from "./smartGet";
import { replaceOldVersions, seedReplaced, versionsReplaced, type ReplaceDeps } from "./versionReplaceRun";
import { entry, episode, movie, places } from "./versionReplacer.fixture";

beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
  } as Storage;
});
afterEach(() => { vi.restoreAllMocks(); });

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
      account: "acct",
      keepOneVersion: () => true,
      tracked: () => [{ pending: dune, transfer: done }],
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
    expect(versionsReplaced("acct")).toContain(500);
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

  it("after a switch to another account, the old account's library isn't read again", async () => {
    const other = { ...dune, transferID: 502 };
    const { deps, log, setEntries } = rig({ stillCurrent: () => false, tracked: () => [{ pending: other, transfer: { ...done, id: 502 } }] });
    setEntries([entry(111, 11, movie(1))]);
    expect(await replaceOldVersions([{ transfer: { ...done, id: 502 }, pending: other }], deps)).toBe(0);
    expect(log.refreshed).toBe(0);
    expect(log.deleted).toEqual([]);
  });

  it("waits while the library doesn't know the new files: reads it again, deletes nothing", async () => {
    const { deps, log, setEntries } = rig();
    setEntries([entry(111, 11, movie(1))]);
    expect(await replaceOldVersions([{ transfer: done, pending: dune }], deps)).toBe(0);
    expect(log.refreshed).toBe(1);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced("acct")).not.toContain(500);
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
    expect(versionsReplaced("acct")).not.toContain(500);
  });

  it("a season download waits until its pack is settled", async () => {
    const season: PendingTransfer = { transferID: 600, tmdbID: 77, kind: "tv", title: "Show", season: 1, releaseName: "Show.S01", addedAt: 0 };
    const { deps, log } = rig();
    await replaceOldVersions([{ transfer: { id: 600, status: "COMPLETED", file_id: 29 }, pending: season }], deps);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced("acct")).not.toContain(600);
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
    expect(versionsReplaced("acct")).toContain(500);
  });

  it("another account by the time it acts: nothing is deleted", async () => {
    const { deps, log } = rig({ stillCurrent: () => false });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
    expect(log.carried).toEqual([]);
  });

  it("downloads the app follows that finished before Keep one version existed are left alone, per account", async () => {
    seedReplaced("acct", [500, 502], [500, 501]);
    seedReplaced("acct", [501], [501]); // only the first seed counts
    expect(versionsReplaced("acct")).toEqual([500]); // 502 isn't followed: never handled anyway
    const { deps, log } = rig();
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced("other")).toEqual([]);
    const other = rig({ account: "other" });
    await replaceOldVersions([{ transfer: done, pending: dune }], other.deps);
    expect(other.log.deleted).toEqual([[11]]);
  });

  it("the handled list keeps the newest 200, and never drops one the app still follows", async () => {
    seedReplaced("acct", Array.from({ length: 250 }, (_, i) => i + 1000).concat([5]), Array.from({ length: 250 }, (_, i) => i + 1000).concat([5]));
    expect(versionsReplaced("acct")).toHaveLength(251);
    const { deps } = rig({ tracked: () => [{ pending: dune, transfer: done }] });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    const kept = versionsReplaced("acct");
    // The newest 200 (1050…1249), and 500, which the app still follows; 5 and 1000 go.
    expect(kept).toHaveLength(201);
    expect(kept).toContain(500);
    expect(kept).not.toContain(5);
    expect(kept).not.toContain(1000);
  });

  it("a newer version is never an old copy of an older download that finished late", async () => {
    // A (500, the 1080p) finished late; B (510, 2160p in 95) was sent after it and is in the library already.
    const b: PendingTransfer = { ...dune, transferID: 510, releaseName: "Dune.2160p" };
    const bDone: PutioTransfer = { id: 510, status: "COMPLETED", file_id: 95, save_parent_id: 10 };
    const withB = { ...places, parents: { ...places.parents, 95: 10 }, names: { ...places.names, 95: "Dune.2160p.HDR" } };
    const { deps, log, setEntries } = rig({
      places: () => withB,
      tracked: () => [{ pending: dune, transfer: done }, { pending: b, transfer: bDone }],
    });
    setEntries([entry(901, 90, movie(1)), entry(951, 95, movie(1))]);
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
  });

  it("processed oldest first: the newer of two finished downloads is the one kept", async () => {
    const b: PendingTransfer = { ...dune, transferID: 520 };
    const bDone: PutioTransfer = { id: 520, status: "COMPLETED", file_id: 96, save_parent_id: 10 };
    const withB = { ...places, parents: { ...places.parents, 96: 10 }, names: { ...places.names, 96: "Dune.4K" } };
    const putio = {
      file: async (id: number) => (id === 96 ? file(96, "Dune.4K", "FOLDER", 10) : files[id] ?? file(id, `${id}.mkv`, "VIDEO", 0)),
      list: async (id: number) => ({ files: id === 96 ? [file(961, "Dune.4K.mkv", "VIDEO", 96)] : id === 90 ? tree[90] : [] }),
      deleteFiles: async (ids: number[]) => { log.deleted.push(ids); },
    };
    const { deps, log, setEntries } = rig({
      places: () => withB,
      tracked: () => [{ pending: dune, transfer: done }, { pending: b, transfer: bDone }],
      putio,
    });
    setEntries([entry(901, 90, movie(1)), entry(961, 96, movie(1))]);
    await replaceOldVersions([{ transfer: bDone, pending: b }, { transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([[90]]);
    expect(log.forgotten).toEqual([[901]]);
    // A went first and was done with (B was newer); taken the other way, A's files would be gone and it would wait.
    expect(log.refreshed).toBe(0);
    expect(versionsReplaced("acct")).toEqual(expect.arrayContaining([500, 520]));
  });

  it("a newer one of the same title put.io names no files for yet: wait", async () => {
    const b: PendingTransfer = { ...dune, transferID: 530 };
    const { deps, log } = rig({ tracked: () => [{ pending: dune, transfer: done }, { pending: b, transfer: { id: 530, status: "DOWNLOADING" } }] });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
    expect(versionsReplaced("acct")).not.toContain(500);
  });

  it("a running download's files are never old copies, even one sent earlier", async () => {
    const early: PendingTransfer = { ...dune, transferID: 400 };
    const { deps, log } = rig({ tracked: () => [{ pending: early, transfer: { id: 400, status: "DOWNLOADING", file_id: 11 } }, { pending: dune, transfer: done }] });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
  });

  it("a pack sent for one episode replaces the old copies of the whole season", async () => {
    localStorage.setItem("pc.packs.settled.v1", JSON.stringify({ 600: { kind: "play", fileID: 292, episodes: 2 } }));
    const pack: PendingTransfer = { transferID: 600, tmdbID: 77, kind: "tv", title: "Show", season: 1, episode: 2, releaseName: "Show.S01.1080p", pack: true, addedAt: 0 };
    const packDone: PutioTransfer = { id: 600, status: "COMPLETED", file_id: 29, save_parent_id: 22 };
    const putio = {
      file: async (id: number) => file(id, `f${id}`, id === 29 || id === 28 ? "FOLDER" : "VIDEO", 22),
      list: async (id: number) => ({ files: id === 29 ? [file(291, "E01.mkv", "VIDEO", 29), file(292, "E02.mkv", "VIDEO", 29)] : id === 28 ? [file(281, "E01.mkv", "VIDEO", 28), file(282, "E02.mkv", "VIDEO", 28)] : [] }),
      deleteFiles: async (ids: number[]) => { log.deleted.push(ids); },
    };
    const { deps, log, setEntries } = rig({ putio, tracked: () => [{ pending: pack, transfer: packDone }] });
    setEntries([entry(281, 28, episode(1, 1)), entry(282, 28, episode(1, 2)), entry(291, 29, episode(1, 1)), entry(292, 29, episode(1, 2))]);
    await replaceOldVersions([{ transfer: packDone, pending: pack }], deps);
    expect(log.deleted).toEqual([[28]]);
  });

  it("the file playing is checked again right before deleting", async () => {
    let playing: number | undefined;
    const putio = {
      file: async (id: number) => files[id] ?? file(id, `${id}.mkv`, "VIDEO", 0),
      list: async (id: number) => { if (id === 11) playing = 111; return { files: tree[id] ?? [] }; },
      deleteFiles: async (ids: number[]) => { log.deleted.push(ids); },
    };
    const { deps, log } = rig({ putio, playingFileID: () => playing });
    await replaceOldVersions([{ transfer: done, pending: dune }], deps);
    expect(log.deleted).toEqual([]);
    expect(log.carried).toEqual([]);
  });

  it("an account switch mid-way stops the deletes", async () => {
    const pack: PendingTransfer = { transferID: 610, tmdbID: 77, kind: "tv", title: "Show", season: 1, episode: 1, releaseName: "Show.S01E01.1080p", addedAt: 0 };
    localStorage.setItem("pc.packs.settled.v1", JSON.stringify({ 610: { kind: "notPack" } }));
    const ready: PutioTransfer = { id: 610, status: "COMPLETED", file_id: 903, save_parent_id: 22 };
    let current = true;
    const putio = {
      file: async (id: number) => file(id, `${id}.mkv`, "VIDEO", 22),
      list: async () => ({ files: [] }),
      deleteFiles: async (ids: number[]) => { log.deleted.push(ids); current = false; },
    };
    // Two loose old copies of S1E1 (one in the season folder, one in the show folder): the first delete switches accounts.
    const { deps, log, setEntries } = rig({ putio, stillCurrent: () => current, tracked: () => [{ pending: pack, transfer: ready }] });
    setEntries([entry(221, 22, episode(1, 1)), entry(211, 21, episode(1, 1)), entry(903, 22, episode(1, 1))]);
    await replaceOldVersions([{ transfer: ready, pending: pack }], deps);
    expect(log.deleted).toEqual([[221]]);
    expect(log.toasts).toEqual([]);
  });

  it("two calls at once handle a transfer once", async () => {
    const { deps, log } = rig();
    await Promise.all([replaceOldVersions([{ transfer: done, pending: dune }], deps), replaceOldVersions([{ transfer: done, pending: dune }], deps)]);
    expect(log.deleted).toEqual([[11]]);
    expect(log.toasts).toHaveLength(1);
  });

  it("an error with one transfer is logged and doesn't hold up the others", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken: PendingTransfer = { ...dune, transferID: 450 };
    const { deps, log } = rig({ entries: () => { throw new Error("boom"); } });
    await replaceOldVersions([{ transfer: { ...done, id: 450, file_id: 91 }, pending: broken }], deps);
    expect(warn).toHaveBeenCalled();
    // Released: a later call looks at it again (here it works).
    const ok = rig();
    await replaceOldVersions([{ transfer: { ...done, id: 450 }, pending: broken }, { transfer: done, pending: dune }], ok.deps);
    expect(ok.log.deleted).toEqual([[11]]);
    expect(log.deleted).toEqual([]);
  });
});

