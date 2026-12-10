// rangeReader.test.ts
import { describe, expect, it } from "vitest";
import { RangeRefused, rangeReader } from "./rangeReader";
import { servingFetch } from "./sampleFiles";

describe("rangeReader", () => {
  it("reads the bytes asked for", async () => {
    const read = rangeReader("u", servingFetch("u", Uint8Array.from([0, 1, 2, 3, 4, 5])));
    expect([...(await read(2, 3))]).toEqual([2, 3, 4]);
  });
  it("refuses a host that ignores Range", async () => {
    await expect(rangeReader("u", servingFetch("u", new Uint8Array(10), { ignoreRange: true }))(0, 4)).rejects.toBeInstanceOf(RangeRefused);
  });
  it("refuses an error status", async () => {
    await expect(rangeReader("u", servingFetch("other", new Uint8Array(10)))(0, 4)).rejects.toBeInstanceOf(RangeRefused);
  });

  /** A body of `total` bytes in 1 MB chunks that counts what was pulled (nothing is pulled ahead: highWaterMark 0). */
  const stream = (total: number) => {
    const seen = { pulled: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      pull(c) { if (seen.pulled >= total) return c.close(); const n = Math.min(1_000_000, total - seen.pulled); seen.pulled += n; c.enqueue(new Uint8Array(n)); },
      cancel() { seen.cancelled = true; },
    }, { highWaterMark: 0 });
    return { seen, body };
  };

  it("stops reading a 206 that sends more than asked, with or without a Content-Range", async () => {
    for (const headers of [{ "content-range": "bytes 0-15/50000000" }, {}] as Record<string, string>[]) {
      const { seen, body } = stream(50_000_000);
      const got = await rangeReader("u", (async () => new Response(body, { status: 206, headers })) as typeof fetch)(0, 16);
      expect(got.length).toBe(16);
      expect(seen.pulled).toBeLessThanOrEqual(2_000_000);
      expect(seen.cancelled).toBe(true);
    }
  });
  it("accepts a 206 whose Content-Range the page can't see", async () => {
    const read = rangeReader("u", (async () => new Response(Uint8Array.from([7, 8, 9]), { status: 206 })) as typeof fetch);
    expect([...(await read(5, 3))]).toEqual([7, 8, 9]);
  });
  it("refuses a Content-Range that starts elsewhere or is bigger than asked", async () => {
    const answer = (range: string) => rangeReader("u", (async () => new Response(new Uint8Array(4), { status: 206, headers: { "content-range": range } })) as typeof fetch)(10, 4);
    await expect(answer("bytes 0-3/100")).rejects.toBeInstanceOf(RangeRefused);
    await expect(answer("bytes 10-19/100")).rejects.toBeInstanceOf(RangeRefused);
    expect(await answer("bytes 10-13/100")).toHaveLength(4);
  });
  it("refuses a Content-Length bigger than asked without reading the body", async () => {
    const { seen, body } = stream(10_000_000);
    const fetchImpl = (async () => new Response(body, { status: 206, headers: { "content-length": "10000000" } })) as typeof fetch;
    await expect(rangeReader("u", fetchImpl)(0, 16)).rejects.toBeInstanceOf(RangeRefused);
    expect(seen.pulled).toBe(0);
  });
  it("aborts and never reads a 200", async () => {
    const { seen, body } = stream(10_000_000);
    let signal: AbortSignal | undefined;
    const fetchImpl = (async (_: unknown, init?: RequestInit) => { signal = init?.signal as AbortSignal; return new Response(body, { status: 200 }); }) as typeof fetch;
    await expect(rangeReader("u", fetchImpl)(0, 16)).rejects.toBeInstanceOf(RangeRefused);
    expect(signal?.aborted).toBe(true);
    expect(seen.pulled).toBe(0);
  });
  it("gives up on a fetch that hangs", async () => {
    const hang = ((_: unknown, init?: RequestInit) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch;
    await expect(rangeReader("u", hang, 20)(0, 4)).rejects.toThrow("aborted");
  });
  it("gives up on a body that stalls", async () => {
    const body = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }, { highWaterMark: 0 });
    const fetchImpl = (async (_: unknown, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => void body.cancel().catch(() => {}));
      return new Response(body, { status: 206 });
    }) as typeof fetch;
    await expect(rangeReader("u", fetchImpl, 20)(0, 4)).rejects.toThrow();
  });
  it("stops when the caller aborts", async () => {
    const controller = new AbortController();
    const f = servingFetch("u", new Uint8Array(10));
    controller.abort();
    await expect(rangeReader("u", f, 8000, controller.signal)(0, 4)).rejects.toThrow();
    expect(f.requests).toHaveLength(0);
  });
  it("reads nothing for no length and refuses a bad offset", async () => {
    const f = servingFetch("u", new Uint8Array(10));
    const read = rangeReader("u", f);
    expect(await read(4, 0)).toHaveLength(0);
    await expect(read(-1, 4)).rejects.toThrow();
    await expect(read(1.5, 4)).rejects.toThrow();
    expect(f.requests).toHaveLength(0);
  });
  it("marks an offset past the end (416) as refused with its status", async () => {
    const fetchImpl = (async () => new Response("", { status: 416 })) as typeof fetch;
    await expect(rangeReader("u", fetchImpl)(99, 4)).rejects.toMatchObject({ status: 416 });
  });
  it("stops a stalled read when the caller aborts mid-read", async () => {
    const body = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }, { highWaterMark: 0 });
    const controller = new AbortController();
    const fetchImpl = (async () => new Response(body, { status: 206 })) as typeof fetch;
    const pending = rangeReader("u", fetchImpl, 8000, controller.signal)(0, 4);
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toThrow();
  });
});
