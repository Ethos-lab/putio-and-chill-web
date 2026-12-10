// theIntroDB.test.ts (src/api/)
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
});
