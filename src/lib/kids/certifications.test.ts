import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryKeyValue } from "../profiles/keyValue";
import type { AgeRating } from "./ageRating";
import { CertificationStore, KNOWN_FOR_MS, MAX_LOOKUPS, RETRY_AFTER_MS, UNKNOWN_FOR_MS, type TitleRef } from "./certifications";

const pg: AgeRating = { certification: "PG", country: "US" };
const up: TitleRef = { tmdbID: 1, kind: "movie" };
const day = 86_400_000;

/** Lookups that answer after `delay` ms (real time), counting calls and how many ran at once. */
function harness(options: { answers?: Record<string, AgeRating>; fails?: boolean; delay?: number; kv?: ReturnType<typeof memoryKeyValue> | null } = {}) {
  const clock = { now: 1_800_000_000_000 };
  const log = { calls: [] as string[], running: 0, peak: 0 };
  const answers = options.answers ?? { "movie-1": pg };
  const lookup = async (ref: TitleRef) => {
    const key = `${ref.kind}-${ref.tmdbID}`;
    log.calls.push(key);
    log.running += 1;
    log.peak = Math.max(log.peak, log.running);
    await new Promise((resolve) => setTimeout(resolve, options.delay ?? 2));
    log.running -= 1;
    if (options.fails) throw new Error("offline");
    return answers[key];
  };
  const store = new CertificationStore({ lookup, now: () => clock.now, kv: options.kv ?? null });
  return { store, clock, log };
}

/** Until nothing is queued or running. */
async function idle(log: { running: number }) {
  for (let i = 0; i < 200; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 3));
    if (log.running === 0) return;
  }
}

afterEach(() => { vi.useRealTimers(); });

describe("CertificationStore", () => {
  it("keeps the native limits", () => {
    expect(KNOWN_FOR_MS).toBe(30 * day);
    expect(UNKNOWN_FOR_MS).toBe(7 * day);
    expect(RETRY_AFTER_MS).toBe(60_000);
    expect(MAX_LOOKUPS).toBe(4);
  });

  it("queues an unknown title and answers once the lookup lands, bumping the version", async () => {
    const { store, log } = harness();
    const before = store.getVersion();
    let heard = 0;
    store.subscribe(() => { heard += 1; });
    expect(store.answer(up)).toEqual({ known: false });
    expect(store.answer(up)).toEqual({ known: false });
    await store.ensure([up]);
    expect(store.answer(up)).toEqual({ known: true, rating: pg });
    expect(store.getVersion()).toBeGreaterThan(before);
    expect(heard).toBeGreaterThan(0);
    expect(log.calls).toHaveLength(1);
  });

  it("returns a rating 31 days old and looks it up again", async () => {
    const { store, clock, log } = harness();
    await store.ensure([up]);
    clock.now += 29 * day;
    expect(store.answer(up)).toEqual({ known: true, rating: pg });
    await idle(log);
    expect(log.calls).toHaveLength(1);
    clock.now += 2 * day;
    expect(store.answer(up)).toEqual({ known: true, rating: pg });
    await idle(log);
    expect(log.calls).toHaveLength(2);
  });

  it("looks up a no-rating answer again after 7 days", async () => {
    const { store, clock, log } = harness({ answers: {} });
    await store.ensure([up]);
    expect(store.answer(up)).toEqual({ known: true, rating: undefined });
    clock.now += 6 * day;
    store.answer(up);
    await idle(log);
    expect(log.calls).toHaveLength(1);
    clock.now += 2 * day;
    store.answer(up);
    await idle(log);
    expect(log.calls).toHaveLength(2);
  });

  it("doesn't retry a failed lookup before 60 s, and tells listeners when the time is up", async () => {
    const { store, clock, log } = harness({ fails: true });
    await store.ensure([up]);
    expect(store.answer(up)).toEqual({ known: false, unavailable: true });
    await idle(log);
    expect(log.calls).toHaveLength(1);
    clock.now += 59_000;
    store.answer(up);
    await idle(log);
    expect(log.calls).toHaveLength(1);
    clock.now += 2_000;
    store.answer(up);
    await idle(log);
    expect(log.calls).toHaveLength(2);
  });

  it("bumps the version once the retry time passes after a failure", async () => {
    vi.useFakeTimers();
    const store = new CertificationStore({ lookup: () => Promise.reject(new Error("offline")), now: () => 0, kv: null });
    store.answer(up);
    await vi.advanceTimersByTimeAsync(0);
    const before = store.getVersion();
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS);
    expect(store.getVersion()).toBe(before + 1);
  });

  it("runs at most four lookups at once, and ensure waits for all of them", async () => {
    const { store, log } = harness({ delay: 10 });
    const refs = Array.from({ length: 10 }, (_, i): TitleRef => ({ tmdbID: i + 1, kind: "movie" }));
    await store.ensure(refs);
    expect(log.peak).toBe(4);
    expect(log.calls).toHaveLength(10);
    expect(refs.every((r) => store.answer(r).known)).toBe(true);
  });

  it("ensure ends for a failed lookup", async () => {
    const { store } = harness({ fails: true });
    await store.ensure([up]);
    expect(store.answer(up)).toEqual({ known: false, unavailable: true });
  });

  it("answers a noted rating without a lookup", async () => {
    const { store, log } = harness();
    store.note(up, pg);
    expect(store.answer(up)).toEqual({ known: true, rating: pg });
    await idle(log);
    expect(log.calls).toHaveLength(0);
  });

  it("keeps answers across instances through the key-value store", async () => {
    const kv = memoryKeyValue();
    const first = harness({ kv });
    await first.store.ensure([up, { tmdbID: 2, kind: "tv" }]);
    first.store.flush();
    expect(kv.data.has("pc.certifications.v1")).toBe(true);
    const second = harness({ kv });
    expect(second.store.answer(up)).toEqual({ known: true, rating: pg });
    expect(second.store.answer({ tmdbID: 2, kind: "tv" })).toEqual({ known: true, rating: undefined });
    await idle(second.log);
    expect(second.log.calls).toHaveLength(0);
  });

  it("reads an unreadable saved file as empty", () => {
    const kv = memoryKeyValue();
    kv.write("pc.certifications.v1", "{not json");
    const { store } = harness({ kv });
    expect(store.answer(up)).toEqual({ known: false });
  });

  it("without a lookup nothing is looked up and ensure returns at once", async () => {
    const store = new CertificationStore({ kv: null });
    await store.ensure([up]);
    expect(store.answer(up)).toEqual({ known: false, unavailable: true });
  });

  it("says a title is unavailable, not on its way, after a failure until the retry asks again", async () => {
    const { store, clock, log } = harness({ fails: true });
    expect(store.answer(up)).toEqual({ known: false });
    await idle(log);
    expect(store.answer(up)).toEqual({ known: false, unavailable: true });
    clock.now += RETRY_AFTER_MS + 1;
    expect(store.answer(up)).toEqual({ known: false });
  });

  it("keeps one retry timer for every failed lookup, firing at each one's retry time", async () => {
    vi.useFakeTimers();
    const clock = { now: 0 };
    const store = new CertificationStore({ lookup: () => Promise.reject(new Error("offline")), now: () => clock.now, kv: null });
    const tick = async (ms: number) => { clock.now += ms; await vi.advanceTimersByTimeAsync(ms); };
    store.answer({ tmdbID: 1, kind: "movie" });
    await tick(0);
    await tick(10_000);
    store.answer({ tmdbID: 2, kind: "movie" });
    await tick(0);
    await tick(10_000);
    store.answer({ tmdbID: 3, kind: "movie" });
    await tick(0);
    expect(vi.getTimerCount()).toBe(1);
    const start = store.getVersion();
    await tick(40_000);
    expect(store.getVersion()).toBe(start + 1);
    expect(vi.getTimerCount()).toBe(1);
    await tick(10_000);
    expect(store.getVersion()).toBe(start + 2);
    await tick(10_000);
    expect(store.getVersion()).toBe(start + 3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("removing the lookup ends every waiter and drops what's queued", async () => {
    const { store, log } = harness({ delay: 30_000 });
    vi.useFakeTimers();
    const refs = Array.from({ length: 6 }, (_, i): TitleRef => ({ tmdbID: i + 1, kind: "movie" }));
    const waiting = store.ensure(refs);
    await vi.advanceTimersByTimeAsync(0);
    expect(log.calls).toHaveLength(MAX_LOOKUPS);
    store.configure(undefined);
    await waiting;
    expect(store.answer(refs[5]!)).toEqual({ known: false, unavailable: true });
    expect(log.calls).toHaveLength(MAX_LOOKUPS);
  });
});
