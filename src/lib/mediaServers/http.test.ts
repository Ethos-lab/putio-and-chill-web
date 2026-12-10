import { describe, expect, it } from "vitest";
import { HttpError, ReachError, request, requestJSON, TimeoutError } from "./http";

const r = (f: typeof fetch, timeoutMs = 1000) => ({ fetch: f, service: "Jellyfin", timeoutMs });

describe("requests", () => {
  it("JSON on 2xx", async () => {
    expect(await requestJSON(r(async () => new Response('{"a":1}')), "https://x/y")).toEqual({ a: 1 });
  });
  it("an HTTP error carries the service and status, never the URL", async () => {
    const e = await request(r(async () => new Response("", { status: 401 })), "https://x/y?token=SECRET").catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e.status).toBe(401);
    expect(String(e.message)).not.toContain("SECRET");
    expect(String(e.message)).not.toContain("https://x");
  });
  it("a network or CORS failure is a ReachError", async () => {
    const e = await request(r(async () => { throw new TypeError("Failed to fetch"); }), "https://x").catch((x) => x);
    expect(e).toBeInstanceOf(ReachError);
  });
  it("too slow is a TimeoutError", async () => {
    const slow: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    expect(await request(r(slow, 10), "https://x").catch((x) => x)).toBeInstanceOf(TimeoutError);
  });
  it("the caller's abort passes through as an AbortError", async () => {
    const slow: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const c = new AbortController();
    const p = request(r(slow, 1000), "https://x", undefined, c.signal);
    c.abort();
    expect((await p.catch((x) => x)).name).toBe("AbortError");
  });
});
