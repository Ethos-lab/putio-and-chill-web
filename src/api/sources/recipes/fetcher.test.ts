import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ANSWER_BYTES, proxyFetcher, readCapped, sourceProxyURL } from "./fetcher";

afterEach(() => { vi.unstubAllGlobals(); });

describe("readCapped", () => {
  it("reads a whole answer", async () => {
    expect(await readCapped(new Response("héllo"))).toEqual({ text: "héllo", truncated: false });
    expect(await readCapped(new Response(null))).toEqual({ text: "", truncated: false });
  });

  it("cuts an answer at the limit, counting bytes", async () => {
    const chunks = ["abc", "déf", "ghi"];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks.shift();
        if (next === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(next));
      },
    });
    expect(await readCapped(new Response(body), 6)).toEqual({ text: "abcdé", truncated: true });
    expect(MAX_ANSWER_BYTES).toBe(5_000_000);
  });
});

describe("proxyFetcher", () => {
  it("goes through /proxy/source/<id> with the token and the file's version, and only method, body and content type", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const fetcher = proxyFetcher(() => "tok", () => "7:2026");
    const answer = await fetcher("knaben", { method: "POST", url: "https://api.example/v1?a=b&c", body: '{"q":1}', contentType: "application/json" });
    expect(answer).toEqual({ status: 200, text: "[]", truncated: false });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(sourceProxyURL("knaben", "https://api.example/v1?a=b&c"));
    expect(url).toBe("/proxy/source/knaben?url=https%3A%2F%2Fapi.example%2Fv1%3Fa%3Db%26c");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe('{"q":1}');
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({ "content-type": "application/json", "x-putio-token": "tok", "x-sources-version": "7:2026" });
  });

  it("reports an answer the proxy cut, and sends no token it doesn't have", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response("partial", { status: 200, headers: { "x-answer-truncated": "1" } }));
    vi.stubGlobal("fetch", fetch);
    const answer = await proxyFetcher(() => undefined, () => undefined)("a", { method: "GET", url: "https://a.example/" });
    expect(answer).toEqual({ status: 200, text: "partial", truncated: true });
    expect([...new Headers(fetch.mock.calls[0][1]?.headers).keys()]).toEqual([]);
  });
});
