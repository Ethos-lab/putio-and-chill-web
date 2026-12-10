import { afterEach, describe, expect, it, vi } from "vitest";
// The real file, as served (the project has no Node types, so not node:fs).
import workerSource from "../../../public/media-auth-sw.js?raw";

const HOUR = 3_600_000;

function loadWorker(now = () => 1000) {
  const listeners: Record<string, (e: any) => void> = {};
  const fetched: Request[] = [];
  const inits: (RequestInit & { targetAddressSpace?: string })[] = [];
  const self = {
    addEventListener: (type: string, fn: (e: any) => void) => { listeners[type] = fn; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  };
  const fetchImpl = async (input: RequestInfo, init: RequestInit = {}) => {
    fetched.push(new Request(input, init));
    inits.push(init);
    return new Response("ok");
  };
  new Function("self", "fetch", "Date", workerSource)(self, fetchImpl, { now });
  const fetchEvent = (url: string, headers: Record<string, string> = {}, init: RequestInit = {}) => {
    let responded: Promise<Response> | undefined;
    listeners.fetch!({ request: new Request(url, { ...init, headers }), respondWith: (p: Promise<Response>) => { responded = p; } });
    return responded;
  };
  const message = (data: unknown) => listeners.message!({ data });
  const set = (prefix: string, value = "Basic abc", until = 5000, extra: object = {}) =>
    message({ type: "media-auth:set", prefix, name: "Authorization", value, until, ...extra });
  return { fetchEvent, message, set, fetched, inits };
}

describe("media-auth service worker", () => {
  it("adds the header only under a live rule's prefix, passing Range through", async () => {
    const w = loadWorker();
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", until: 5000 });
    await w.fetchEvent("https://dav.example.com/Movies/a.mp4", { Range: "bytes=0-99" });
    expect(w.fetched[0]!.headers.get("authorization")).toBe("Basic abc");
    expect(w.fetched[0]!.headers.get("range")).toBe("bytes=0-99");
    expect(w.fetched[0]!.credentials).toBe("omit");
    expect(w.fetchEvent("https://other.example.com/a.mp4")).toBeUndefined();
  });
  it("an expired rule doesn't apply; clear empties it", () => {
    let t = 1000;
    const w = loadWorker(() => t);
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", until: 2000 });
    t = 2001;
    expect(w.fetchEvent("https://dav.example.com/a.mp4")).toBeUndefined();
    t = 1000;
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", until: 2000 });
    w.message({ type: "media-auth:clear", prefix: "https://dav.example.com/" });
    expect(w.fetchEvent("https://dav.example.com/a.mp4")).toBeUndefined();
  });
  it("ignores messages that aren't its own and headers it doesn't allow", () => {
    const w = loadWorker();
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Cookie", value: "x", until: 5000 });
    w.message("hello");
    expect(w.fetchEvent("https://dav.example.com/a.mp4")).toBeUndefined();
  });
  it("leaves the page's own listings alone: a PROPFIND keeps its body", () => {
    const w = loadWorker();
    w.set("https://dav.example.com/");
    expect(w.fetchEvent("https://dav.example.com/Movies/", { Depth: "1" }, { method: "PROPFIND", body: "<x/>" })).toBeUndefined();
    expect(w.fetched).toHaveLength(0);
  });
  it("leaves a request that signs itself alone (the page's own subtitle and chapter reads)", () => {
    const w = loadWorker();
    w.set("https://dav.example.com/");
    expect(w.fetchEvent("https://dav.example.com/a.en.srt", { Authorization: "Basic own" })).toBeUndefined();
    expect(w.fetchEvent("https://dav.example.com/a.mp4", { authorization: "Basic own", Range: "bytes=0-9" })).toBeUndefined();
    expect(w.fetched).toHaveLength(0);
  });
  it("asks for the home network (targetAddressSpace) only for a local rule", async () => {
    const w = loadWorker();
    w.set("http://192.168.1.5:8080/dav/", "Basic lan", 5000, { local: true });
    w.set("https://dav.example.com/", "Basic web", 5000, { local: false });
    await w.fetchEvent("http://192.168.1.5:8080/dav/a.mp4");
    await w.fetchEvent("https://dav.example.com/a.mp4");
    expect(w.inits[0]!.targetAddressSpace).toBe("local");
    expect(w.fetched[0]!.headers.get("authorization")).toBe("Basic lan");
    expect(w.inits[1]).not.toHaveProperty("targetAddressSpace");
  });
  it("takes only an http(s) prefix that ends in /, and matches it by origin and whole path segments", async () => {
    const w = loadWorker();
    for (const prefix of ["https://nas", "https://nas/dav", "ftp://nas/", "https://nas/dav/?x=1", "https://nas/dav/#x", "not a url", "/dav/"]) w.set(prefix);
    for (const url of ["https://nas/a.mp4", "https://nas/dav/a.mp4", "https://nas.evil.com/a.mp4"]) expect(w.fetchEvent(url)).toBeUndefined();
    w.set("https://nas/dav/");
    expect(w.fetchEvent("https://nas.evil.com/dav/a.mp4")).toBeUndefined();
    expect(w.fetchEvent("https://nas/dav-other/a.mp4")).toBeUndefined();
    expect(w.fetchEvent("https://nas:8443/dav/a.mp4")).toBeUndefined();
    expect(w.fetchEvent("http://nas/dav/a.mp4")).toBeUndefined();
    await w.fetchEvent("https://nas/dav/Movies/a.mp4");
    expect(w.fetched).toHaveLength(1);
  });
  it("takes only a finite until, and never more than 6 h ahead", () => {
    let t = 1000;
    const w = loadWorker(() => t);
    w.set("https://a.example.com/", "Basic a", Infinity);
    w.set("https://b.example.com/", "Basic b", NaN);
    expect(w.fetchEvent("https://a.example.com/x.mp4")).toBeUndefined();
    expect(w.fetchEvent("https://b.example.com/x.mp4")).toBeUndefined();
    w.set("https://c.example.com/", "Basic c", 1000 + 48 * HOUR);
    t = 1000 + 6 * HOUR - 1;
    expect(w.fetchEvent("https://c.example.com/x.mp4")).toBeDefined();
    t = 1000 + 6 * HOUR;
    expect(w.fetchEvent("https://c.example.com/x.mp4")).toBeUndefined();
  });
  it("the longest matching prefix wins, whatever the order", async () => {
    const w = loadWorker();
    w.set("https://nas/dav2/", "Basic inner");
    w.set("https://nas/", "Basic outer");
    await w.fetchEvent("https://nas/dav2/a.mp4");
    await w.fetchEvent("https://nas/other/a.mp4");
    expect(w.fetched.map((r) => r.headers.get("authorization"))).toEqual(["Basic inner", "Basic outer"]);
  });
  it("sweeps every expired rule on each event, not only the one a request matches", async () => {
    let t = 1000;
    const w = loadWorker(() => t);
    w.set("https://old.example.com/", "Basic old", 2000);
    w.set("https://new.example.com/", "Basic new", 9000);
    t = 3000;
    // A request elsewhere drops the expired rule; winding the clock back can't revive it.
    await w.fetchEvent("https://new.example.com/a.mp4");
    t = 1000;
    expect(w.fetchEvent("https://old.example.com/a.mp4")).toBeUndefined();
    // A message sweeps too.
    w.set("https://old.example.com/", "Basic old", 2000);
    t = 3000;
    w.message("hello");
    t = 1000;
    expect(w.fetchEvent("https://old.example.com/a.mp4")).toBeUndefined();
  });
});

describe("holdMediaAuth (the page's side)", () => {
  async function setup(controlled: boolean) {
    const posted: unknown[] = [];
    const sw = { state: "activated", postMessage: (m: unknown) => posted.push(m) };
    const registered: [string, RegistrationOptions | undefined][] = [];
    const listeners: Record<string, () => void> = {};
    const container: Record<string, any> = {
      controller: controlled ? sw : null,
      register: async (url: string, options?: RegistrationOptions) => { registered.push([url, options]); return { active: sw }; },
      ready: Promise.resolve({ active: sw }),
      addEventListener: (type: string, fn: () => void) => { listeners[type] = fn; },
      removeEventListener: (type: string, fn: () => void) => { if (listeners[type] === fn) delete listeners[type]; },
    };
    vi.stubGlobal("navigator", { serviceWorker: container });
    vi.stubGlobal("window", { isSecureContext: true });
    vi.resetModules();
    const mod = await import("./mediaAuth");
    return { mod, posted, registered, listeners, container };
  }
  const rule = { prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", local: false };
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("registers once at scope /, posts the rule for 6 h, again every 20 s, and clears it on stop", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { mod, posted, registered } = await setup(true);
    expect(mod.mediaAuthSupported()).toBe(true);
    const hold = await mod.holdMediaAuth(rule);
    expect(registered).toEqual([["/media-auth-sw.js", { scope: "/" }]]);
    expect(posted).toEqual([{ type: "media-auth:set", ...rule, until: 1_000_000 + 6 * 3_600_000 }]);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(posted).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(posted).toHaveLength(2);
    expect(posted[1]).toEqual({ type: "media-auth:set", ...rule, until: 1_020_000 + 6 * 3_600_000 });
    await hold.repost();
    expect(posted).toHaveLength(3);
    hold.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(posted[3]).toEqual({ type: "media-auth:clear", prefix: rule.prefix });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(posted).toHaveLength(4);
    (await mod.holdMediaAuth(rule)).stop();
    expect(registered).toHaveLength(1);
  });

  it("waits for the worker to control the page the first time", async () => {
    const { mod, posted, listeners } = await setup(false);
    let held = false;
    const holding = mod.holdMediaAuth(rule).then((h) => { held = true; return h; });
    await new Promise((r) => setTimeout(r, 0));
    expect(posted).toHaveLength(1);
    expect(held).toBe(false);
    listeners.controllerchange!();
    (await holding).stop();
    expect(held).toBe(true);
  });

  it("tells the worker when the server is on the home network", async () => {
    const { mod, posted } = await setup(true);
    (await mod.holdMediaAuth({ ...rule, prefix: "http://192.168.1.5/", local: true })).stop();
    expect(posted[0]).toMatchObject({ type: "media-auth:set", prefix: "http://192.168.1.5/", local: true });
  });

  it("gives up after 10 s without control: clears the rule, rejects, and never reposts", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { mod, posted, listeners } = await setup(false);
    expect(mod.MEDIA_AUTH_CONTROL_TIMEOUT_MS).toBe(10_000);
    let outcome: unknown = "pending";
    const holding = mod.holdMediaAuth(rule).then(() => "held", (e: Error) => e);
    void holding.then((o) => { outcome = o; });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(outcome).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBeInstanceOf(Error);
    expect(String((outcome as Error).message)).not.toContain("Basic");
    expect(posted).toEqual([
      { type: "media-auth:set", ...rule, until: 1_000_000 + 6 * 3_600_000 },
      { type: "media-auth:clear", prefix: rule.prefix },
    ]);
    // Control that arrives late starts nothing.
    listeners.controllerchange?.();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(posted).toHaveLength(2);
  });

  it("the 10 s bound also covers a worker that never starts", async () => {
    vi.useFakeTimers();
    const { mod, posted, container } = await setup(false);
    const installing = { state: "installing", postMessage: (m: unknown) => posted.push(m) };
    container.register = async () => ({ active: installing });
    container.ready = new Promise(() => {});
    let outcome: unknown = "pending";
    void mod.holdMediaAuth(rule).then(() => "held", (e: Error) => e).then((o) => { outcome = o; });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(outcome).toBeInstanceOf(Error);
    expect(posted).toEqual([]);
  });

  it("isn't supported without service workers or outside a secure context", async () => {
    const { mod } = await setup(true);
    vi.stubGlobal("window", { isSecureContext: false });
    expect(mod.mediaAuthSupported()).toBe(false);
    vi.stubGlobal("navigator", {});
    expect(mod.mediaAuthSupported()).toBe(false);
  });
});
