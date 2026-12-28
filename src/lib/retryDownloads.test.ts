import { beforeEach, describe, expect, it, vi } from "vitest";
import { PutioError, type PutioTransfer } from "../api/putio";
import { canRetry, retryable, retryDownloads, withRevived, type RoomOutcome } from "./retryDownloads";
import { pendingTransfers, savePendingTransfers, type PendingTransfer } from "./smartGet";

vi.stubGlobal("localStorage", (() => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } };
})());

const NOW = 1_000_000;
const failed = (id: number, extra: Partial<PutioTransfer> = {}): PutioTransfer => ({ id, status: "ERROR", name: `Name ${id}`, size: 1000, ...extra });
const full = (id: number) => failed(id, { error_message: "Not enough disk space" });
const pend = (transferID: number, extra: Partial<PendingTransfer> = {}): PendingTransfer =>
  ({ transferID, tmdbID: transferID, kind: "movie", title: `Movie ${transferID}`, releaseName: "x", link: `magnet:?xt=urn:btih:${String(transferID).padStart(40, "a")}`, addedAt: transferID, ...extra });

function fake(live: PutioTransfer[], retry: (id: number) => PutioTransfer = (id) => ({ id, status: "IN_QUEUE" })) {
  const calls: string[] = [];
  return {
    calls,
    putio: {
      transfers: async () => live,
      retryTransfer: async (id: number) => { calls.push(`retry ${id}`); return retry(id); },
      addTransfer: async (_url: string, parent?: number) => { calls.push(`add ${parent}`); return { id: 900, status: "IN_QUEUE" }; },
      list: async () => ({ files: [{ id: 7, name: "Movies", file_type: "FOLDER" }] }),
      createFolder: async (name: string) => { throw new Error(`made ${name}`); },
    } as unknown as Parameters<typeof retryDownloads>[0],
  };
}
const never = async (): Promise<RoomOutcome> => { throw new Error("must not ask"); };

beforeEach(() => savePendingTransfers([]));

describe("what can be tried again", () => {
  const none = new Set<string>();
  it("a failed one, not a running or finished one, nor a fake", () => {
    expect(canRetry(failed(1), undefined, none)).toBe(true);
    for (const status of ["DOWNLOADING", "COMPLETED", "IN_QUEUE"]) expect(canRetry({ id: 1, status }, undefined, none)).toBe(false);
    const hash = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a";
    expect(canRetry(failed(1, { hash }), undefined, new Set([hash]))).toBe(false);
  });
  it("Retry All leaves out one whose title was sent again since", () => {
    const again = [pend(1, { tmdbID: 5 }), pend(2, { tmdbID: 5 }), pend(3, { tmdbID: 6 })];
    expect(retryable([failed(1), { id: 2, status: "DOWNLOADING" }, failed(3), failed(4)], again, none).map((t) => t.id)).toEqual([3, 4]);
    expect(retryable([failed(1), failed(2)], again, none).map((t) => t.id)).toEqual([2]);
  });
  it("tells episodes, and titles TMDB doesn't know, apart", () => {
    const list = [pend(1, { tmdbID: 5, kind: "tv", season: 1, episode: 1 }), pend(2, { tmdbID: 5, kind: "tv", season: 1, episode: 2 }), pend(3, { tmdbID: 0 }), pend(4, { tmdbID: 0 })];
    expect(retryable([1, 2, 3, 4].map((id) => failed(id)), list, none)).toHaveLength(4);
  });
});

describe("trying again", () => {
  it("retries it on put.io and goes on following it", async () => {
    savePendingTransfers([pend(1)]);
    const { putio, calls } = fake([failed(1)], (id) => failed(id + 100));
    const result = await retryDownloads(putio, [failed(1)], never, NOW);
    expect(calls).toEqual(["retry 1"]);
    expect(result.message).toBe("Trying Movie 1 again");
    // put.io's old error isn't shown again while it queues.
    expect(result.revived).toMatchObject([{ from: 1, transfer: { id: 101, status: "IN_QUEUE", error_message: undefined } }]);
    expect(pendingTransfers()).toMatchObject([{ transferID: 101, tmdbID: 1, addedAt: NOW }]);
  });
  it("leaves one alone that runs or finished after all", async () => {
    const { putio, calls } = fake([{ id: 1, status: "DOWNLOADING" }]);
    expect((await retryDownloads(putio, [failed(1)], never)).revived).toEqual([{ from: 1, transfer: { id: 1, status: "DOWNLOADING" } }]);
    expect(calls).toEqual([]);
  });
  it("sends it again, to its folder, when put.io no longer lists it", async () => {
    savePendingTransfers([pend(1)]);
    const { putio, calls } = fake([]);
    await retryDownloads(putio, [failed(1)], never);
    expect(calls).toEqual(["add 7"]);
    expect(pendingTransfers().map((p) => p.transferID)).toEqual([900]);
  });
  it("says why one couldn't be", async () => {
    const { putio } = fake([failed(1)], () => { throw new PutioError(500, ""); });
    expect((await retryDownloads(putio, [failed(1)], never)).message).toBe("put.io is having trouble. Try again later.");
    expect((await retryDownloads(fake([]).putio, [failed(1)], never)).message).toContain("Get it again");
  });
  it("carries on past the ones that can't be", async () => {
    const { putio } = fake([1, 2, 3].map((id) => failed(id)), (id) => { if (id === 2) throw new PutioError(500, ""); return { id, status: "IN_QUEUE" }; });
    const result = await retryDownloads(putio, [1, 2, 3].map((id) => failed(id)), never);
    expect(result.message).toBe("Trying 2 downloads again. 1 couldn't be.");
    expect(result.revived.map((r) => r.from)).toEqual([1, 3]);
  });
  it("asks once for all that need space, and retries the others without", async () => {
    const { putio, calls } = fake([failed(1), full(2), full(3)]);
    const withRoom = vi.fn(async (short: PutioTransfer[], run: () => Promise<void>): Promise<RoomOutcome> => {
      expect(short.map((t) => t.id)).toEqual([2, 3]);
      expect(calls).toEqual(["retry 1"]);
      await run();
      return { kind: "retried", note: "Freed 2 GB · Getting 2 downloads" };
    });
    const result = await retryDownloads(putio, [failed(1), full(2), full(3)], withRoom);
    expect(withRoom).toHaveBeenCalledOnce();
    expect(calls).toEqual(["retry 1", "retry 2", "retry 3"]);
    expect(result.message).toBe("Freed 2 GB · Getting 2 downloads");
    expect(result.revived).toHaveLength(3);
  });
  it("a no retries nothing that needs space", async () => {
    const { putio, calls } = fake([failed(1), full(2), full(3)]);
    const no = async (): Promise<RoomOutcome> => ({ kind: "declined" });
    expect((await retryDownloads(putio, [full(2)], no)).message).toBe("Name 2 wasn't retried.");
    expect((await retryDownloads(putio, [failed(1), full(2), full(3)], no)).message).toBe("Trying 1 download again. 2 still need space.");
    expect(calls).toEqual(["retry 1"]);
  });
  it("puts the ones on their way in the list until put.io is read again", () => {
    const list = [failed(1), failed(2), { id: 3, status: "DOWNLOADING" }];
    const revived = [{ from: 1, transfer: { id: 1, status: "IN_QUEUE" } }, { from: 2, transfer: { id: 9, status: "IN_QUEUE" } }, { from: 5, transfer: { id: 10, status: "IN_QUEUE" } }];
    expect(withRevived(list, revived).map((t) => [t.id, t.status])).toEqual([[10, "IN_QUEUE"], [1, "IN_QUEUE"], [9, "IN_QUEUE"], [3, "DOWNLOADING"]]);
  });
});
