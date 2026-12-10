import { describe, expect, it } from "vitest";
import { HttpError, ParseError, ReachError, request, requestCappedBytes, requestJSON, requestText, TimeoutError } from "./http";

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

  it("an unreadable JSON body is a service-only error that never quotes the body", async () => {
    const e = (await requestJSON(r(async () => new Response("not json secret-token")), "https://x").catch((x) => x)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toContain("Jellyfin");
    expect(e.message).toContain("wasn't readable");
    expect(String(e.message)).not.toContain("secret-token");
    expect(String(e)).not.toContain("secret-token");
  });
  it("the timeout covers reading the body", async () => {
    const stalled: typeof fetch = async (_u, init) => {
      const body = new ReadableStream({
        start(c) { init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError"))); },
      });
      return new Response(body);
    };
    expect(await requestJSON(r(stalled, 20), "https://x").catch((x) => x)).toBeInstanceOf(TimeoutError);
  });
  it("text: the timeout and the caller's abort cover reading the body", async () => {
    expect(await requestText(r(async () => new Response("WEBVTT")), "https://x")).toBe("WEBVTT");
    const stalled: typeof fetch = async (_u, init) => {
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("WEBVTT\n"));
          init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(body);
    };
    expect(await requestText(r(stalled, 20), "https://x").catch((x) => x)).toBeInstanceOf(TimeoutError);
    const c = new AbortController();
    const p = requestText(r(stalled, 1000), "https://x", {}, c.signal);
    await new Promise((resolve) => setTimeout(resolve, 5));
    c.abort();
    expect((await p.catch((x) => x)).name).toBe("AbortError");
  });
  it("text: an HTTP error carries only the service and status", async () => {
    const e = await requestText(r(async () => new Response("", { status: 404 })), "https://x/y?token=SECRET").catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(String(e.message)).not.toContain("SECRET");
  });
  it("a signal in init is kept and combined with the timeout", async () => {
    const slow: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const c = new AbortController();
    const p = request(r(slow, 1000), "https://x", { signal: c.signal });
    c.abort();
    expect((await p.catch((x) => x)).name).toBe("AbortError");
    expect(await request(r(slow, 10), "https://x", { signal: new AbortController().signal }).catch((x) => x)).toBeInstanceOf(TimeoutError);
  });
  it("headers merge from a Headers object or an array, keeping Accept by default", async () => {
    let seen: Headers | undefined;
    const spy: typeof fetch = async (_u, init) => { seen = new Headers(init?.headers); return new Response("{}"); };
    await requestJSON(r(spy), "https://x", { headers: new Headers({ "X-A": "1" }) });
    expect(seen?.get("x-a")).toBe("1");
    expect(seen?.get("accept")).toBe("application/json");
    await requestJSON(r(spy), "https://x", { headers: [["X-B", "2"], ["accept", "text/plain"]] });
    expect(seen?.get("x-b")).toBe("2");
    expect(seen?.get("accept")).toBe("text/plain");
  });
  it("a capped read: a bigger Content-Length or a body that runs past the cap is a ParseError", async () => {
    let cancelled = false;
    const big = () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(4)); }, cancel() { cancelled = true; } }));
    expect(await requestCappedBytes(r(async () => big()), "https://x", {}, 10).catch((x) => x)).toBeInstanceOf(ParseError);
    expect(cancelled).toBe(true);
    const declared = async () => new Response("small", { headers: { "content-length": "11" } });
    expect(await requestCappedBytes(r(declared), "https://x", {}, 10).catch((x) => x)).toBeInstanceOf(ParseError);
    // Bytes, not text: the caller decodes (subtitles may be in a legacy encoding).
    expect(await requestCappedBytes(r(async () => new Response(new Uint8Array([0x63, 0xe9]))), "https://x", {}, 10)).toEqual(new Uint8Array([0x63, 0xe9]));
  });
  it("a capped read's timeout covers the body", async () => {
    const stalled: typeof fetch = async (_u, init) => new Response(new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(1)); init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError"))); },
    }));
    expect(await requestCappedBytes(r(stalled, 10), "https://x", {}, 10).catch((x) => x)).toBeInstanceOf(TimeoutError);
  });
});
