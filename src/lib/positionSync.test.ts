import { beforeEach, describe, expect, it, vi } from "vitest";
import { LibraryIndex } from "./library";
import { PositionSync } from "./positionSync";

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

describe("PositionSync and profiles", () => {
  function stub() {
    const calls: string[] = [];
    return {
      calls,
      getStartFrom: async (id: number) => { calls.push(`get ${id}`); return 1200; },
      setStartFrom: async (id: number, seconds: number) => { calls.push(`set ${id} ${seconds}`); },
      resetStartFrom: async (id: number) => { calls.push(`reset ${id}`); },
    };
  }
  const heat = { id: 1, name: "Heat.1995.mkv", startFrom: 0, match: { tmdbID: 949, kind: "movie" as const, title: "Heat" } };

  it("the main profile reads and sends put.io's positions", async () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat], updatedAt: 1, scope: "standard" }));
    const index = new LibraryIndex();
    const putio = stub();
    const sync = new PositionSync(index, 0);
    await sync.save(putio, 1, 500, 6000);
    await sync.check(putio);
    expect(putio.calls).toEqual(["set 1 500", "get 1"]);
  });

  it("a found credits start lowers the watched point: finishing resets put.io", async () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat], updatedAt: 1, scope: "standard" }));
    const putio = stub();
    await new PositionSync(new LibraryIndex(), 0).save(putio, 1, 6480, 7200, 6480);
    expect(putio.calls).toEqual(["reset 1"]);
  });

  it("without a credits start the same position is only saved", async () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat], updatedAt: 1, scope: "standard" }));
    const putio = stub();
    await new PositionSync(new LibraryIndex(), 0).save(putio, 1, 6480, 7200);
    expect(putio.calls).toEqual(["set 1 6480"]);
  });

  it("another profile's positions stay here: check, sends and reads make no put.io calls; finishing marks it here", async () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat], updatedAt: 1, scope: "standard" }));
    const index = new LibraryIndex();
    index.adoptWatchState({ positions: {}, hiddenCards: {}, log: [], seen: {} }, false);
    const putio = stub();
    const sync = new PositionSync(index, 0);
    await sync.check(putio);
    await sync.save(putio, 1, 500, 6000);
    await sync.sendPending(putio);
    await sync.fetch(putio, 1, 1000);
    await sync.finish(putio, 1, 6000);
    expect(putio.calls).toEqual([]);
    expect(index.isFileWatched(1)).toBe(true);
    expect(index.pendingPositions()).toEqual([]);
  });

  it("a send queued while main was active never pushes another profile's position after a switch", async () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat], updatedAt: 1, scope: "standard" }));
    const index = new LibraryIndex();
    const calls: string[] = [];
    let release = () => {};
    const slow = {
      getStartFrom: async () => 0,
      setStartFrom: (id: number, seconds: number) => {
        calls.push(`set ${id} ${seconds}`);
        // Only the first send waits (until the switch has happened).
        return calls.length > 1 ? Promise.resolve() : new Promise<void>((resolve) => { release = resolve; });
      },
      resetStartFrom: async (id: number) => { calls.push(`reset ${id}`); },
    };
    const sync = new PositionSync(index, 0);
    const first = sync.save(slow, 1, 500, 6000);
    const second = sync.save(slow, 1, 600, 6000); // Queued behind the first.
    while (!calls.length) await Promise.resolve(); // The first send is out, waiting for put.io.
    index.adoptWatchState({ positions: { 1: { seconds: 900, at: 5, source: "device", pending: true } }, hiddenCards: {}, log: [], seen: {} }, false);
    release();
    await Promise.all([first, second]);
    // The first send reads the newest save (600); the queued one, run after the switch, sends nothing.
    expect(calls).toEqual(["set 1 600"]);
  });
  it("fetchAll reads every id, and one failing id neither stops the others nor rejects", async () => {
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat], updatedAt: 1, scope: "standard" }));
    const calls: number[] = [];
    const putio = {
      ...stub(),
      getStartFrom: async (id: number) => { calls.push(id); if (id === 2) throw new Error("down"); return 700; },
    };
    await new PositionSync(new LibraryIndex(), 0).fetchAll(putio, [1, 2, 3, 3], 1000);
    expect(calls.sort()).toEqual([1, 2, 3]);
  });

  it("fetchAll stamps every copy of a batch with one read time: the further-along copy wins", async () => {
    const other = { ...heat, id: 2, name: "Heat.1995.1080p.mkv" };
    localStorage.setItem("pc.library.v1", JSON.stringify({ entries: [heat, other], updatedAt: 1, scope: "standard" }));
    const index = new LibraryIndex();
    let clock = 1_000_000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => (clock += 1)); // every read of the clock is later
    try {
      const putio = { ...stub(), getStartFrom: async (id: number) => (id === 1 ? 3000 : 1000) };
      await new PositionSync(index, 0).fetchAll(putio, [1, 2], 1000);
    } finally { spy.mockRestore(); }
    expect(index.position(1)?.watchedAt).toBe(index.position(2)?.watchedAt);
    expect(index.resumeForTitleOf(heat)).toEqual({ seconds: 3000 });
  });

  it("fetchAll makes no put.io calls for another profile", async () => {
    const index = new LibraryIndex();
    index.adoptWatchState({ positions: {}, hiddenCards: {}, log: [], seen: {} }, false);
    const putio = stub();
    await new PositionSync(index, 0).fetchAll(putio, [1, 2], 1000);
    expect(putio.calls).toEqual([]);
  });
});
