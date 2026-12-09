import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceError } from "../types";
import { MAX_ANSWER_BYTES, proxyFetcher, readCapped, sendRecipeRequest, sourceProxyURL, type RecipeResponse } from "./fetcher";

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
    expect(answer).toEqual({ status: 200, text: "[]", truncated: false, proxyError: false });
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
    expect(answer).toEqual({ status: 200, text: "partial", truncated: true, proxyError: false });
    expect([...new Headers(fetch.mock.calls[0][1]?.headers).keys()]).toEqual([]);
  });
});

describe("proxyFetcher: the proxy's own answers", () => {
  it("are told apart by x-proxy-error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("That address isn't one of this source's.", { status: 403, headers: { "x-proxy-error": "1" } })));
    expect(await proxyFetcher(() => "t", () => undefined)("a", { method: "GET", url: "https://a.example/" }))
      .toEqual({ status: 403, text: "That address isn't one of this source's.", truncated: false, proxyError: true });
  });
});

describe("sendRecipeRequest", () => {
  const answering = (response: Partial<RecipeResponse>) => async () => ({ status: 200, text: "", truncated: false, ...response });
  const failure = (response: Partial<RecipeResponse>) => sendRecipeRequest("src", answering(response), { method: "GET", url: "https://a.example/" }).then(() => undefined, (e: unknown) => e as SourceError);

  it("a source's error answer is plain words, never its number", async () => {
    for (const [status, words] of [[503, "didn't answer"], [500, "didn't answer"], [404, "didn't answer"], [403, "refused the search"], [401, "refused the search"], [429, "refused the search"], [302, "sent the search somewhere else"]] as const) {
      const error = await failure({ status, text: `error ${status}` });
      expect(error).toBeInstanceOf(SourceError);
      expect(error).toMatchObject({ source: "src", message: words, sentence: false });
      expect(error!.message).not.toMatch(/\d/);
    }
  });

  it("the proxy's own readable sentence is shown as it is", async () => {
    const error = await failure({ status: 403, text: "That address isn't one of this source's.\n", proxyError: true });
    expect(error).toMatchObject({ message: "That address isn't one of this source's.", sentence: true });
  });

  it("a proxy answer that isn't readable gets plain words", async () => {
    for (const text of ["", "<html>Bad gateway</html>", "Error 502", "x".repeat(300)]) {
      const error = await failure({ status: 502, text, proxyError: true });
      expect(error).toMatchObject({ message: "didn't answer", sentence: false });
    }
  });

  it("a 2xx answer comes back", async () => {
    expect(await sendRecipeRequest("src", answering({ text: "ok" }), { method: "GET", url: "https://a.example/" })).toMatchObject({ status: 200, text: "ok" });
  });
});
