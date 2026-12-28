import { describe, expect, it, vi } from "vitest";
import { PutioError, type PutioAccount, type PutioFile, type PutioTrash, type PutioTrashFile } from "../api/putio";
import { requiredSpace } from "./makeRoom";
import { makeRoomOnPutio, makeRoomWithoutAsking, neededFor, offerExplanation, offerMessage, planFor, readRoomFolders, type PlanInputs, type RoomOffer } from "./makeRoomRun";
import { entries, folders, rules } from "./makeRoom.fixture";

/** put.io whose free space follows what's in it: `size` minus every file, and (with `trashCounts`) the Trash too. */
class SpacePutio {
  files = new Map<number, PutioFile>();
  trashed: PutioTrashFile[] = [];
  size = 30_000;
  trashCounts = false;
  deleteCalls: number[][] = [];
  trashDeleteCalls: number[][] = [];

  constructor() {
    for (const f of folders) this.files.set(f.id, f);
    for (const e of entries) this.files.set(e.id, { id: e.id, name: e.name, file_type: "VIDEO", size: e.size, parent_id: e.parentID, created_at: e.createdAt });
  }
  children(id: number) { return [...this.files.values()].filter((f) => (f.parent_id ?? 0) === id); }
  private reachable(id: number): PutioFile[] { return this.children(id).flatMap((f) => [f, ...(f.file_type === "FOLDER" ? this.reachable(f.id) : [])]); }
  get used() {
    const files = this.reachable(0).filter((f) => f.file_type !== "FOLDER").reduce((s, f) => s + (f.size ?? 0), 0);
    return files + (this.trashCounts ? this.trashed.reduce((s, f) => s + (f.size ?? 0), 0) : 0);
  }
  async account(): Promise<PutioAccount> { return { username: "me", disk: { avail: this.size - this.used, size: this.size, used: this.used } }; }
  async list(id: number) {
    if (id !== 0 && !this.reachable(0).some((f) => f.id === id)) throw new PutioError(404, "gone");
    return { files: this.children(id) };
  }
  async deleteFiles(ids: number[]) {
    this.deleteCalls.push(ids);
    for (const id of ids) {
      const f = this.files.get(id)!;
      this.trashed.push({ id, name: f.name, file_type: f.file_type, size: f.size });
      this.files.set(id, { ...f, parent_id: -1 });
    }
  }
  async trash(): Promise<PutioTrash> { return { files: this.trashed }; }
  async deleteFromTrash(ids: number[]) {
    this.trashDeleteCalls.push(ids);
    this.trashed = this.trashed.filter((f) => !ids.includes(f.id));
  }
  async emptyTrash() { throw new Error("the whole Trash must never be emptied"); }
}

async function rig(sizeOver: number, extra: Partial<PlanInputs> = {}) {
  const putio = new SpacePutio();
  const avail = (await putio.account()).disk!.avail;
  const size = avail + sizeOver;
  const plan = await planFor(putio, requiredSpace(size) - avail, {
    entries, isWatched: (id) => rules.watched.has(id), resumeSeconds: (e) => rules.positions.get(e.id) ?? 0,
    myList: [{ tmdbID: 4, kind: "movie", title: "Movie 4" }], lastSeen: () => undefined, ...extra,
  });
  return { putio, avail, size, required: requiredSpace(size), plan };
}

const quick = { settleMs: 0 };

describe("making room", () => {
  it("reads Movies and TV Series fresh, and nothing else", async () => {
    const found = await readRoomFolders(new SpacePutio());
    expect(found.map((f) => f.id).sort((a, b) => a - b)).toEqual([10, 11, 13, 14, 15, 20, 21, 22, 23]);
  });

  it("plans from the library with My List and positions, longest unseen first", async () => {
    const { plan } = await rig(5000);
    expect(plan.candidates.map((c) => c.id)).toEqual([22, 23, 211, 212, 15, 11, 12]);
    expect(plan.suggested).toEqual([22]);
  });

  it("orders by when each video was last seen, and keeps the download with the file playing", async () => {
    const seen = Date.parse("2026-11-01T00:00:00Z");
    const { plan } = await rig(5000, { lastSeen: (id) => (id === 221 ? seen : undefined), playingFileID: 151 });
    expect(plan.candidates.map((c) => c.id)).toEqual([23, 211, 212, 11, 12, 22]);
    expect(plan.candidates.find((c) => c.id === 22)?.seenAt).toBe(seen);
  });

  it("deletes a whole download it offered", async () => {
    const { putio, plan, required } = await rig(100);
    const step = await makeRoomOnPutio(putio, plan, new Set([15]), required, "Dune", quick);
    expect(putio.deleteCalls).toEqual([[15]]);
    expect(step.forgotten.sort()).toEqual([151, 152]);
  });

  it("deletes only the confirmed items, then is ready", async () => {
    const { putio, plan, required } = await rig(5000);
    const step = await makeRoomOnPutio(putio, plan, new Set([23, 11, 999, 13]), required, "Dune", quick);
    expect(putio.deleteCalls).toEqual([[23, 11]]);
    expect(step).toMatchObject({ kind: "ready", freed: 6600 });
    expect(step.forgotten.sort()).toEqual([111, 231]);
    expect(putio.trashDeleteCalls).toEqual([]);
  });

  it("removes what went from the Trash too when put.io still counts it there, and only that", async () => {
    const { putio, plan, required } = await rig(2000);
    putio.trashCounts = true;
    await putio.deleteFiles([301]);
    putio.deleteCalls = [];
    const steps: string[] = [];
    const result = await makeRoomOnPutio(putio, plan, new Set(plan.suggested), required, "Dune", { ...quick, onStep: (s) => steps.push(s) });
    expect(putio.deleteCalls).toEqual([[22]]);
    expect(putio.trashDeleteCalls).toEqual([[22]]);
    expect(putio.trashed.map((f) => f.id)).toEqual([301]);
    expect(result.kind).toBe("ready");
    expect(steps).toEqual(["Checking…", "Deleting…", "Checking free space…", "Deleting from Trash…"]);
  });

  it("leaves the Trash alone when put.io only needed a moment to count the space", async () => {
    const { putio, plan, required } = await rig(2000);
    const real = putio.account.bind(putio);
    let reads = 0;
    putio.account = async () => (++reads === 1 ? { username: "me", disk: { avail: 0, size: 1, used: 1 } } : real());
    expect((await makeRoomOnPutio(putio, plan, new Set(plan.suggested), required, "Dune", quick)).kind).toBe("ready");
    expect(putio.trashDeleteCalls).toEqual([]);
  });

  it("says so and sends nothing when put.io still shows too little after the Trash", async () => {
    const { putio, plan, required } = await rig(100);
    putio.size -= 6000;
    const result = await makeRoomOnPutio(putio, plan, new Set(plan.suggested), required, "Dune", quick);
    expect(putio.trashDeleteCalls).toEqual([plan.suggested]);
    expect(result.kind).toBe("failed");
    expect(result.message).toContain("still shows only");
  });

  it("deletes nothing when a folder got new videos since the library was read", async () => {
    const { putio, plan, required } = await rig(100);
    putio.files.set(223, { id: 223, name: "S01E03.mkv", file_type: "VIDEO", size: 3000, parent_id: 22 });
    putio.size += 3000;
    const step = await makeRoomOnPutio(putio, plan, new Set(plan.suggested), required, "Dune", quick);
    expect(putio.deleteCalls).toEqual([]);
    expect(step).toMatchObject({ kind: "failed", titles: [] });
    expect(step.message).toContain("Nothing was deleted");
  });

  it("explains plainly when nothing can be done", async () => {
    const { plan } = await rig(1_000_000);
    const offer: RoomOffer = { title: "Dune", size: 2_000_000, avail: 1000, plan };
    expect(plan.suggested).toEqual([]);
    expect(offerExplanation(offer)).toContain("would free only");
    expect(offerExplanation({ ...offer, plan: undefined })).toContain("Settings");
    expect(offerMessage({ title: "Severance · Season 2", size: 7_400_000_000, avail: 2_100_000_000 })).toBe("Severance · Season 2 needs 7.4 GB, you have 2.1 GB free.");
    expect(offerMessage({ title: "3 downloads", size: 7_400_000_000, avail: 2_100_000_000, retrying: 3 })).toBe("3 downloads need 7.4 GB, you have 2.1 GB free.");
    expect(neededFor({ size: 1000, avail: 1000 })).toBe(20);
  });

  it("keeps what's there of every download being got", async () => {
    const all = (await rig(5000)).plan.candidates.map((c) => c.id);
    const kept = entries.find((e) => e.parentID === 22)!.match!;
    const { plan } = await rig(5000, { otherTargets: [{ tmdbID: kept.tmdbID, kind: kept.kind, season: kept.season }] });
    expect(all).toContain(22);
    expect(plan.candidates.map((c) => c.id)).not.toContain(22);
  });
});

describe("making room without asking", () => {
  const offerOf = async () => { const { putio, size, avail, plan } = await rig(2000); return { putio, offer: { title: "Dune", size, avail, plan } satisfies RoomOffer }; };
  const make = (putio: SpacePutio) => (o: RoomOffer & { plan: NonNullable<RoomOffer["plan"]> }) => makeRoomOnPutio(putio, o.plan, new Set(o.plan.suggested), requiredSpace(o.size), o.title, quick);

  it("deletes the suggestion, sends, and says what went", async () => {
    const { putio, offer } = await offerOf();
    const log: string[] = [];
    const done = await makeRoomWithoutAsking({ again: async () => offer, make: make(putio), onDeleted: (r) => log.push(`gone ${r.forgotten}`), run: async () => { log.push("run"); } });
    expect(putio.deleteCalls).toEqual([offer.plan.suggested]);
    expect(log[0]).toContain("gone");
    expect(log[1]).toBe("run");
    expect(done).toMatchObject({ kind: "done", note: expect.stringMatching(/^Deleted .+ to make room \(.+\) · Getting Dune$/) });
  });

  it("deletes nothing when it fits by now", async () => {
    const run = vi.fn(async () => {}), makeIt = vi.fn();
    expect(await makeRoomWithoutAsking({ again: async () => undefined, make: makeIt, onDeleted: () => {}, run })).toEqual({ kind: "done", note: "" });
    expect(run).toHaveBeenCalledOnce();
    expect(makeIt).not.toHaveBeenCalled();
  });

  it("goes one at a time, reading the space again for the second", async () => {
    const { putio, offer } = await offerOf();
    const log: string[] = [];
    const again = async () => { log.push("read"); return putio.deleteCalls.length ? undefined : offer; };
    const run = async () => { await Promise.resolve(); log.push("run"); };
    await Promise.all([1, 2].map(() => makeRoomWithoutAsking({ again, make: make(putio), onDeleted: () => {}, run })));
    expect(putio.deleteCalls).toHaveLength(1);
    expect(log).toEqual(["read", "run", "read", "run"]);
  });

  it("hands back what went wrong, without sending", async () => {
    const { putio, offer } = await offerOf();
    putio.size -= 20_000;
    const run = vi.fn(async () => {});
    const result = await makeRoomWithoutAsking({ again: async () => offer, make: make(putio), onDeleted: () => {}, run });
    expect(result).toMatchObject({ kind: "ask", offer: { failure: expect.stringContaining("still shows only") } });
    expect(run).not.toHaveBeenCalled();
  });

  it("says what was deleted when the send fails, and the next one still goes", async () => {
    const { putio, offer } = await offerOf();
    const failing = makeRoomWithoutAsking({ again: async () => offer, make: make(putio), onDeleted: () => {}, run: async () => { throw new PutioError(500, ""); } });
    await expect(failing).rejects.toThrow(/^Deleted .+ but couldn't send Dune to put\.io\. put\.io is having trouble/);
    expect(await makeRoomWithoutAsking({ again: async () => undefined, make: make(putio), onDeleted: () => {}, run: async () => {} })).toMatchObject({ kind: "done" });
  });
});
