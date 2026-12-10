import { afterEach, describe, expect, it, vi } from "vitest";
// The real file, as served (the project has no Node types, so not node:fs).
import workerSource from "../../../public/media-auth-sw.js?raw";

function loadWorker(now = () => 1000) {
  const listeners: Record<string, (e: any) => void> = {};
  const fetched: Request[] = [];
  const self = {
    addEventListener: (type: string, fn: (e: any) => void) => { listeners[type] = fn; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  };
  const fetchImpl = async (req: Request) => { fetched.push(req); return new Response("ok"); };
  new Function("self", "fetch", "Date", workerSource)(self, fetchImpl, { now });
  const fetchEvent = (url: string, headers: Record<string, string> = {}, init: RequestInit = {}) => {
    let responded: Promise<Response> | undefined;
    listeners.fetch!({ request: new Request(url, { ...init, headers }), respondWith: (p: Promise<Response>) => { responded = p; } });
    return responded;
  };
  const message = (data: unknown) => listeners.message!({ data });
  return { fetchEvent, message, fetched };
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
    w.message({ type: "media-auth:set", prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc", until: 5000 });
    expect(w.fetchEvent("https://dav.example.com/Movies/", { Depth: "1" }, { method: "PROPFIND", body: "<x/>" })).toBeUndefined();
    expect(w.fetched).toHaveLength(0);
  });
});

describe("holdMediaAuth (the page's side)", () => {
  async function setup(controlled: boolean) {
    const posted: unknown[] = [];
    const sw = { state: "activated", postMessage: (m: unknown) => posted.push(m) };
    const registered: [string, RegistrationOptions | undefined][] = [];
    const listeners: Record<string, () => void> = {};
    const container = {
      controller: controlled ? sw : null,
      register: async (url: string, options?: RegistrationOptions) => { registered.push([url, options]); return { active: sw }; },
      ready: Promise.resolve({ active: sw }),
      addEventListener: (type: string, fn: () => void) => { listeners[type] = fn; },
    };
    vi.stubGlobal("navigator", { serviceWorker: container });
    vi.stubGlobal("window", { isSecureContext: true });
    vi.resetModules();
    const mod = await import("./mediaAuth");
    return { mod, posted, registered, listeners, container };
  }
  const rule = { prefix: "https://dav.example.com/", name: "Authorization", value: "Basic abc" };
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

  it("isn't supported without service workers or outside a secure context", async () => {
    const { mod } = await setup(true);
    vi.stubGlobal("window", { isSecureContext: false });
    expect(mod.mediaAuthSupported()).toBe(false);
    vi.stubGlobal("navigator", {});
    expect(mod.mediaAuthSupported()).toBe(false);
  });
});
