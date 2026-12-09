import { describe, expect, it } from "vitest";
import recipesText from "./recipes/fixtures/search-sources.json?raw";
import { decodeSourcesFile } from "./recipes/sourcesFile";
import { allowedTarget, cacheKey, FILE_CACHE_SECONDS, handleSourceProxy, LAST_GOOD_LABEL, parseSourceProxyPath, SOURCE_PROXY_PREFIX, upstreamHeaders } from "./sourceProxy";

const found = { fileID: 7, updatedAt: "2026-12-01T00:00:00", text: recipesText };
const recipe = (id: string) => decodeSourcesFile(recipesText).sources.find((s) => s.id === id)!;

function deps(upstream: (url: string, init: RequestInit) => Response = () => new Response("[]", { headers: { "content-type": "application/json" } })) {
  const calls: { url: string; init: RequestInit }[] = [];
  const store = new Map<string, string>();
  const ttls = new Map<string, number>();
  let lookups = 0;
  return {
    calls, store, ttls, get lookups() { return lookups; },
    deps: {
      fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return upstream(url, init); }) as typeof fetch,
      lookup: async (token: string) => { lookups++; return token === "good" ? found : undefined; },
      cache: { get: async (k: string) => store.get(k), put: async (k: string, v: string, ttl: number) => { store.set(k, v); ttls.set(k, ttl); } },
    },
  };
}
const req = (path: string, headers: Record<string, string> = { "x-putio-token": "good" }, method = "GET") =>
  new Request(`https://app.example${path}`, { method, headers });
const tpb = (q: string) => `/proxy/source/apibay?url=${encodeURIComponent(`https://apibay.org/q.php?q=${q}&cat=0`)}`;
const proxied = (id: string, url: string) => `/proxy/source/${id}?url=${encodeURIComponent(url)}`;

describe("handleSourceProxy (the brief's cases)", () => {
  it("no token → 401", async () => { expect((await handleSourceProxy(req(tpb("dune"), {}), deps().deps)).status).toBe(401); });
  it("a token with no file → 404", async () => { expect((await handleSourceProxy(req(tpb("dune"), { "x-putio-token": "other" }), deps().deps)).status).toBe(404); });
  it("unknown recipe → 404", async () => { expect((await handleSourceProxy(req("/proxy/source/nope?url=https%3A%2F%2Fapibay.org%2F"), deps().deps)).status).toBe(404); });
  it("a host of another recipe → 403", async () => {
    const d = deps();
    expect((await handleSourceProxy(req(`/proxy/source/apibay?url=${encodeURIComponent("https://api.knaben.org/v1")}`), d.deps)).status).toBe(403);
    expect(d.calls).toEqual([]);
  });
  it("http: and credentials → 403", async () => {
    for (const u of ["http://apibay.org/q.php", "https://x:y@apibay.org/q.php"]) {
      expect((await handleSourceProxy(req(`/proxy/source/apibay?url=${encodeURIComponent(u)}`), deps().deps)).status).toBe(403);
    }
  });
  it("forwards with the recipe's headers and no cookies", async () => {
    const d = deps();
    const url = `/proxy/source/torrentgalaxy?url=${encodeURIComponent("https://torrentgalaxy.info/get-posts/keywords:dune:order:-se/")}`;
    await handleSourceProxy(new Request(`https://app.example${url}`, { headers: { "x-putio-token": "good", cookie: "a=b" } }), d.deps);
    const sent = d.calls[0].init.headers as Record<string, string>;
    expect(sent["User-Agent"]).toContain("Safari");
    expect(Object.keys(sent).map((k) => k.toLowerCase())).not.toContain("cookie");
    expect(Object.keys(sent).map((k) => k.toLowerCase())).not.toContain("x-putio-token");
  });
  it("redirects: false returns the redirect", async () => {
    const d = deps(() => new Response(null, { status: 302, headers: { location: "https://torrentgalaxy.info/" } }));
    const url = `/proxy/source/torrentgalaxy?url=${encodeURIComponent("https://torrentgalaxy.info/post-detail/abc")}`;
    expect((await handleSourceProxy(req(url), d.deps)).status).toBe(302);
    expect(d.calls).toHaveLength(1);
  });
  it("a redirect off the recipe's hosts → 403", async () => {
    const d = deps((u) => u.includes("apibay") ? new Response(null, { status: 301, headers: { location: "https://evil.example/" } }) : new Response("x"));
    expect((await handleSourceProxy(req(tpb("dune")), d.deps)).status).toBe(403);
  });
  it("caches the file by version", async () => {
    const d = deps();
    const h = { "x-putio-token": "good", "x-sources-version": "7:2026-12-01T00:00:00" };
    await handleSourceProxy(req(tpb("a"), h), d.deps);
    await handleSourceProxy(req(tpb("b"), h), d.deps);
    expect(d.lookups).toBe(1);
    await handleSourceProxy(req(tpb("c"), { ...h, "x-sources-version": "7:2026-12-02T00:00:00" }), d.deps);
    expect(d.lookups).toBe(2);
  });
  it("cuts answers at 5 MB", async () => {
    const d = deps(() => new Response("x".repeat(5_000_001)));
    const res = await handleSourceProxy(req(tpb("dune")), d.deps);
    expect(res.headers.get("x-answer-truncated")).toBe("1");
    expect((await res.text()).length).toBe(5_000_000);
  });
});

describe("handleSourceProxy", () => {
  it("answers with the status, body and content type only, never cached", async () => {
    const d = deps(() => new Response('[{"a":1}]', { status: 200, headers: { "content-type": "application/json", "set-cookie": "s=1", "x-other": "y" } }));
    const res = await handleSourceProxy(req(tpb("dune")), d.deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('[{"a":1}]');
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-other")).toBeNull();
    expect(res.headers.get("x-answer-truncated")).toBeNull();
    expect(d.calls[0].url).toBe("https://apibay.org/q.php?q=dune&cat=0");
    expect(d.calls[0].init.redirect).toBe("manual");
  });

  it("no url → 403 without reaching anything", async () => {
    const d = deps();
    expect((await handleSourceProxy(req("/proxy/source/apibay"), d.deps)).status).toBe(403);
    expect(d.calls).toEqual([]);
  });

  it("checks the token before the file", async () => {
    const d = deps();
    expect((await handleSourceProxy(req(tpb("dune"), { "x-sources-version": "7:x" }), d.deps)).status).toBe(401);
    expect(d.lookups).toBe(0);
  });

  it("a path that isn't one recipe → 404", async () => {
    for (const path of ["/proxy/source/", "/proxy/source/a/b?url=https%3A%2F%2Fapibay.org%2F"]) {
      expect((await handleSourceProxy(req(path), deps().deps)).status).toBe(404);
    }
  });

  it("put.io refusing the token → 401; another lookup failure → 502 without the token", async () => {
    const base = deps().deps;
    const refused = await handleSourceProxy(req(tpb("dune"), { "x-putio-token": "secret-token" }), { ...base, lookup: async () => { throw Object.assign(new Error("no"), { status: 401 }); } });
    expect(refused.status).toBe(401);
    const failed = await handleSourceProxy(req(tpb("dune"), { "x-putio-token": "secret-token" }), { ...base, lookup: async () => { throw Object.assign(new Error("secret-token broke"), { status: 500 }); } });
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("secret-token");
  });

  it("a broken file with no last good copy → 502, said by the proxy", async () => {
    const base = deps().deps;
    const res = await handleSourceProxy(req(tpb("dune")), { ...base, lookup: async () => ({ ...found, text: "{" }) });
    expect(res.status).toBe(502);
    expect(res.headers.get("x-proxy-error")).toBe("1");
    expect(await res.text()).toBe("The search sources file can't be read.");
  });

  it("a broken file falls back to the account's last good copy", async () => {
    const d = deps();
    // A good read first: kept as the last good copy (never under the raw token).
    await handleSourceProxy(req(tpb("a")), d.deps);
    const lastGoodKey = await cacheKey("good", LAST_GOOD_LABEL);
    expect(d.store.get(lastGoodKey)).toBe(recipesText);
    expect([...d.store.keys()].some((k) => k.includes("good"))).toBe(false);
    // The file is broken now and the version entry is gone (the hour passed).
    d.store.delete(await cacheKey("good", "7:2026-12-01T00:00:00"));
    const res = await handleSourceProxy(req(tpb("dune"), { "x-putio-token": "good", "x-sources-version": "7:2026-12-01T00:00:00" }), { ...d.deps, lookup: async () => ({ ...found, updatedAt: "2026-12-05T00:00:00", text: "{" }) });
    expect(res.status).toBe(200);
    expect(d.calls.at(-1)!.url).toBe("https://apibay.org/q.php?q=dune&cat=0");
    // Another account's last good copy is never used.
    const other = await handleSourceProxy(req(tpb("dune"), { "x-putio-token": "other" }), { ...d.deps, lookup: async () => ({ ...found, text: "{" }) });
    expect(other.status).toBe(502);
  });

  it("a stale version is cached too, so an edited file costs one lookup until the browser reloads", async () => {
    const d = deps();
    const stale = { "x-putio-token": "good", "x-sources-version": "7:2026-11-01T00:00:00" };
    await handleSourceProxy(req(tpb("a"), stale), d.deps);
    await handleSourceProxy(req(tpb("b"), stale), d.deps);
    expect(d.lookups).toBe(1);
    expect(d.ttls.get(await cacheKey("good", "7:2026-11-01T00:00:00"))).toBe(FILE_CACHE_SECONDS);
    expect(d.ttls.get(await cacheKey("good", "7:2026-12-01T00:00:00"))).toBe(FILE_CACHE_SECONDS);
    // Still per account.
    expect((await handleSourceProxy(req(tpb("a"), { ...stale, "x-putio-token": "other" }), d.deps)).status).toBe(404);
    expect(d.lookups).toBe(2);
  });

  it("the proxy's own answers carry x-proxy-error; a source's don't", async () => {
    const d = deps(() => new Response("nope", { status: 403 }));
    const own = await handleSourceProxy(req(`/proxy/source/apibay?url=${encodeURIComponent("https://evil.example/")}`), d.deps);
    expect(own.status).toBe(403);
    expect(own.headers.get("x-proxy-error")).toBe("1");
    const upstream = await handleSourceProxy(req(tpb("dune")), d.deps);
    expect(upstream.status).toBe(403);
    expect(upstream.headers.get("x-proxy-error")).toBeNull();
  });

  it("a body that breaks off → 502 with a plain message", async () => {
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode("[{")); }
        else controller.error(new TypeError("connection reset"));
      },
    });
    const d = deps(() => new Response(body, { status: 200 }));
    const res = await handleSourceProxy(req(tpb("dune")), d.deps);
    expect(res.status).toBe(502);
    expect(res.headers.get("x-proxy-error")).toBe("1");
    expect(await res.text()).toBe("The source stopped answering partway.");
  });

  it("anything unexpected → 502, never a bare 500", async () => {
    const exploding = { ...deps().deps, get lookup(): never { throw new Error("boom"); } };
    const res = await handleSourceProxy(req(tpb("dune")), exploding);
    expect(res.status).toBe(502);
    expect(res.headers.get("x-proxy-error")).toBe("1");
  });

  it("a cache that fails is skipped", async () => {
    const d = deps();
    const cache = { get: async () => { throw new Error("down"); }, put: async () => { throw new Error("down"); } };
    const res = await handleSourceProxy(req(tpb("dune"), { "x-putio-token": "good", "x-sources-version": "7:2026-12-01T00:00:00" }), { ...d.deps, cache });
    expect(res.status).toBe(200);
    expect(d.lookups).toBe(1);
  });

  it("without x-sources-version always looks the file up, and stores it under the found version", async () => {
    const d = deps();
    await handleSourceProxy(req(tpb("a")), d.deps);
    await handleSourceProxy(req(tpb("b")), d.deps);
    expect(d.lookups).toBe(2);
    expect(d.store.get(await cacheKey("good", "7:2026-12-01T00:00:00"))).toBe(recipesText);
    expect([...d.store.keys()].sort()).toEqual([await cacheKey("good", "7:2026-12-01T00:00:00"), await cacheKey("good", LAST_GOOD_LABEL)].sort());
  });

  it("the cached file is the caller's own: another token looks its file up", async () => {
    const d = deps();
    const h = (token: string) => ({ "x-putio-token": token, "x-sources-version": "7:2026-12-01T00:00:00" });
    await handleSourceProxy(req(tpb("a"), h("good")), d.deps);
    expect((await handleSourceProxy(req(tpb("a"), h("other")), d.deps)).status).toBe(404);
    expect(d.lookups).toBe(2);
  });

  it("methods: GET and HEAD always, POST only for a recipe that posts", async () => {
    const d = deps();
    const post = await handleSourceProxy(new Request(`https://app.example${tpb("dune")}`, { method: "POST", headers: { "x-putio-token": "good" }, body: "{}" }), d.deps);
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    expect((await handleSourceProxy(req(tpb("dune"), undefined, "DELETE"), d.deps)).status).toBe(405);
    expect(d.calls).toEqual([]);

    const head = await handleSourceProxy(req(tpb("dune"), undefined, "HEAD"), d.deps);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(d.calls[0].init.method).toBe("HEAD");
  });

  it("a POST recipe gets the body and the caller's content type", async () => {
    const d = deps();
    const res = await handleSourceProxy(new Request(`https://app.example${proxied("knaben", "https://api.knaben.org/v1")}`, {
      method: "POST",
      headers: { "x-putio-token": "good", "content-type": "application/json", authorization: "Bearer x", origin: "https://app.example" },
      body: '{"query":"dune"}',
    }), d.deps);
    expect(res.status).toBe(200);
    const { init } = d.calls[0];
    expect(init.method).toBe("POST");
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe('{"query":"dune"}');
    expect(init.headers).toEqual({ "content-type": "application/json" });
  });

  it("follows up to three redirects on the recipe's hosts", async () => {
    let n = 0;
    const d = deps((u) => (++n <= 3 ? new Response(null, { status: 302, headers: { location: `/q.php?hop=${n}` } }) : new Response(`done ${u}`)));
    const res = await handleSourceProxy(req(tpb("dune")), d.deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("done https://apibay.org/q.php?hop=3");
    expect(d.calls).toHaveLength(4);
  });

  it("a fourth redirect is an error", async () => {
    const d = deps(() => new Response(null, { status: 302, headers: { location: "https://apibay.org/again" } }));
    const res = await handleSourceProxy(req(tpb("dune")), d.deps);
    expect(res.status).toBe(502);
    expect(d.calls).toHaveLength(4);
  });

  it("a redirect without a location comes back as it is", async () => {
    const d = deps(() => new Response(null, { status: 302 }));
    expect((await handleSourceProxy(req(tpb("dune")), d.deps)).status).toBe(302);
  });

  it("a returned redirect carries no location or body", async () => {
    const d = deps(() => new Response("moved", { status: 301, headers: { location: "https://torrentgalaxy.info/x" } }));
    const res = await handleSourceProxy(req(proxied("torrentgalaxy", "https://torrentgalaxy.info/post-detail/abc")), d.deps);
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.text()).toBe("");
  });

  it("a source that can't be reached → 502", async () => {
    const d = deps(() => { throw new TypeError("fetch failed"); });
    expect((await handleSourceProxy(req(tpb("dune")), d.deps)).status).toBe(502);
  });
});

describe("parseSourceProxyPath", () => {
  it("reads the recipe id", () => {
    expect(SOURCE_PROXY_PREFIX).toBe("/proxy/source/");
    expect(parseSourceProxyPath("/proxy/source/apibay")).toBe("apibay");
    expect(parseSourceProxyPath("/proxy/source/my%20source")).toBe("my source");
    expect(parseSourceProxyPath("/proxy/source/")).toBeUndefined();
    expect(parseSourceProxyPath("/proxy/source/a/b")).toBeUndefined();
    expect(parseSourceProxyPath("/proxy/apibay/q.php")).toBeUndefined();
    expect(parseSourceProxyPath("/proxy/source/%E0%A4%A")).toBeUndefined();
  });
});

describe("allowedTarget", () => {
  it("allows the recipe's request, detail and file-list hosts over https", () => {
    expect(allowedTarget(recipe("apibay"), "https://apibay.org/f.php?id=1")?.href).toBe("https://apibay.org/f.php?id=1");
    expect(allowedTarget(recipe("apibay"), "https://APIBAY.org/q.php")?.hostname).toBe("apibay.org");
    expect(allowedTarget(recipe("torrentgalaxy"), "https://torrentgalaxy.info/post-detail/abc")).toBeDefined();
  });
  it("refuses everything else", () => {
    for (const target of [
      "http://apibay.org/q.php",
      "https://user@apibay.org/q.php",
      "https://apibay.org.evil.example/",
      "https://evil.example/?apibay.org",
      "https://apibay.org:8443/q.php",
      "https://api.knaben.org/v1",
      "not a url",
      "",
    ]) expect(allowedTarget(recipe("apibay"), target), target).toBeUndefined();
  });
  it("a torznab recipe reaches its server", () => {
    const text = JSON.stringify({ version: 1, sources: [{ id: "tz", name: "TZ", type: "torznab", torznab: { url: "https://indexer.example:9117/api" } }] });
    const tz = decodeSourcesFile(text).sources[0];
    expect(allowedTarget(tz, "https://indexer.example:9117/api?t=search")).toBeDefined();
    expect(allowedTarget(tz, "https://indexer.example/api?t=search")).toBeUndefined();
    expect(upstreamHeaders(tz, null)).toEqual({});
  });
});

describe("upstreamHeaders", () => {
  it("the recipe's headers, and the caller's content type in place of the recipe's", () => {
    const text = JSON.stringify({ version: 1, sources: [{ id: "two", name: "Two", type: "json", fields: { name: "n" }, request: [
      { url: "https://a.example/s", headers: { "X-Key": "a", "Content-Type": "text/plain" } },
      { url: "https://b.example/s", headers: { "X-Key": "b" } },
    ] }] });
    const two = decodeSourcesFile(text).sources[0];
    expect(upstreamHeaders(two, null)).toEqual({ "X-Key": "a", "Content-Type": "text/plain" });
    expect(upstreamHeaders(two, "application/json")).toEqual({ "X-Key": "a", "content-type": "application/json" });
    expect(upstreamHeaders(two, null, new URL("https://b.example/s"))).toEqual({ "X-Key": "b" });
    expect(upstreamHeaders(two, null, new URL("https://c.example/s"))).toEqual({ "X-Key": "a", "Content-Type": "text/plain" });
  });
});

describe("cacheKey", () => {
  it("is a SHA-256 of token and version, in hex", async () => {
    const key = await cacheKey("good", "7:2026-12-01T00:00:00");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toBe(await cacheKey("good", "7:2026-12-02T00:00:00"));
    expect(key).not.toBe(await cacheKey("other", "7:2026-12-01T00:00:00"));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("good|7:2026-12-01T00:00:00"));
    expect(key).toBe([...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""));
  });
});
