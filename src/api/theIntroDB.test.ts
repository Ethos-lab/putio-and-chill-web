import { describe, expect, it } from "vitest";
import { IntroDBError, theIntroDBRange } from "./theIntroDB";

const answer = (status: number, body: unknown, seen: string[]) => (async (input: RequestInfo | URL, init?: RequestInit) => {
  seen.push(String(input));
  expect(new Headers(init?.headers).get("Accept")).toBe("application/json");
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

describe("TheIntroDB", () => {
  it("asks for the episode with its length and reads the first intro with an end", async () => {
    const seen: string[] = [];
    const range = await theIntroDBRange(1396, 1, 1, 2_600_000, answer(200, { intro: [{ start_ms: null, end_ms: null }, { start_ms: 228674, end_ms: 246134 }], credits: [{ start_ms: 1 }] }, seen));
    expect(range).toEqual({ start: 228.674, end: 246.134 });
    expect(seen[0]).toBe("https://api.theintrodb.org/v4/media?tmdb_id=1396&season=1&episode=1&duration_ms=2600000");
  });
  it("a null start is 0; an unknown length is left out", async () => {
    const seen: string[] = [];
    expect(await theIntroDBRange(82728, 1, 1, undefined, answer(200, { intro: [{ start_ms: null, end_ms: 26005 }] }, seen))).toEqual({ start: 0, end: 26.005 });
    expect(seen[0]).not.toContain("duration_ms");
  });
  it("404 is none; other errors throw", async () => {
    expect(await theIntroDBRange(1, 1, 1, 0, answer(404, { error: "media not found", code: "episode_not_found" }, []))).toBeUndefined();
    await expect(theIntroDBRange(1, 1, 1, 0, answer(429, {}, []))).rejects.toBeInstanceOf(IntroDBError);
  });
  it("no intro entry is none", async () => {
    expect(await theIntroDBRange(1, 1, 1, 0, answer(200, { intro: [] }, []))).toBeUndefined();
  });
  it("skips a segment whose end isn't after its start", async () => {
    expect(await theIntroDBRange(1, 1, 1, 0, answer(200, { intro: [{ start_ms: 90000, end_ms: 30000 }, { start_ms: 5000, end_ms: 5000 }, { start_ms: 10000, end_ms: 40000 }] }, []))).toEqual({ start: 10, end: 40 });
    expect(await theIntroDBRange(1, 1, 1, 0, answer(200, { intro: [{ start_ms: 9, end_ms: 3 }] }, []))).toBeUndefined();
  });
  it("odd shapes throw instead of being coerced", async () => {
    for (const body of [{}, { intro: null }, { intro: "x" }, { intro: {} }, null, 5]) {
      await expect(theIntroDBRange(1, 1, 1, 0, answer(200, body, []))).rejects.toBeInstanceOf(IntroDBError);
    }
  });
  it("only numbers count; a null or missing start is 0", async () => {
    expect(await theIntroDBRange(1, 1, 1, 0, answer(200, { intro: [{ start_ms: "1", end_ms: 5000 }, { start_ms: 0, end_ms: "9" }, null, 7, { end_ms: 8000 }] }, []))).toEqual({ start: 0, end: 8 });
  });
  it("asks without referrer or credentials", async () => {
    let init: RequestInit | undefined;
    await theIntroDBRange(1, 1, 1, 0, (async (_u: RequestInfo | URL, i?: RequestInit) => { init = i; return new Response("{\"intro\":[]}"); }) as typeof fetch);
    expect(init?.referrerPolicy).toBe("no-referrer");
    expect(init?.credentials).toBe("omit");
  });
  const hang = ((_u: RequestInfo | URL, i?: RequestInit) => new Promise<Response>((_, reject) => {
    i?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  })) as typeof fetch;
  it("times out", async () => {
    await expect(theIntroDBRange(1, 1, 1, 0, hang, 10)).rejects.toThrow();
  });
  it("the caller's signal aborts it, before or during the ask", async () => {
    const c = new AbortController();
    const p = theIntroDBRange(1, 1, 1, 0, hang, 5000, c.signal);
    c.abort();
    await expect(p).rejects.toThrow();
    await expect(theIntroDBRange(1, 1, 1, 0, hang, 5000, c.signal)).rejects.toThrow();
  });
});
