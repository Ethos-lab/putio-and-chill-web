import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const good = JSON.stringify({ version: 1, sources: [{ id: "one", name: "One", type: "json", request: { url: "https://example.org/s?q={query}" }, fields: { name: "title" } }] });
const found = (updatedAt: string, text: string) => async () => ({ fileID: 1, updatedAt, text });

beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  vi.resetModules();
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const load = () => import("./sourcesFile");

describe("reloadSourcesFile", () => {
  it("starts unknown", async () => {
    const m = await load();
    expect(m.sourcesStatus()).toEqual({ state: "unknown" });
    expect(m.sourcesVersionHeader()).toBeUndefined();
  });

  it("no file → none", async () => {
    const m = await load();
    expect((await m.reloadSourcesFile("t", { force: true, lookup: async () => undefined })).state).toBe("none");
  });

  it("a good file → loaded with its version", async () => {
    const m = await load();
    const s = await m.reloadSourcesFile("t", { force: true, lookup: found("u1", good) });
    expect(s).toMatchObject({ state: "loaded", version: "1:u1" });
    expect(s.state === "loaded" && s.file.sources.map((x) => x.id)).toEqual(["one"]);
    expect(m.sourcesVersionHeader()).toBe("1:u1");
  });

  it("a broken file keeps the last good copy and reports the error", async () => {
    const m = await load();
    await m.reloadSourcesFile("t", { force: true, lookup: found("u1", good) });
    const s = await m.reloadSourcesFile("t", { force: true, lookup: found("u2", "{") });
    expect(s.state).toBe("loaded");
    expect(s.state === "loaded" && s.error?.line).toBe(1);
    expect(s.state === "loaded" && s.version).toBe("1:u1");
  });

  it("a broken file and no good copy → error", async () => {
    const m = await load();
    const s = await m.reloadSourcesFile("t", { force: true, lookup: found("u1", "{") });
    expect(s).toMatchObject({ state: "error", line: 1 });
  });

  it("the file deleted → none, cached copy cleared", async () => {
    const m = await load();
    await m.reloadSourcesFile("t", { force: true, lookup: found("u1", good) });
    expect((await m.reloadSourcesFile("t", { force: true, lookup: async () => undefined })).state).toBe("none");
    expect(m.sourcesVersionHeader()).toBeUndefined();
    expect(m.sourcesStatus()).toMatchObject({ state: "none" });
    vi.resetModules();
    expect((await load()).sourcesStatus()).toEqual({ state: "unknown" });
  });

  it("put.io unreachable keeps what was loaded", async () => {
    const m = await load();
    await m.reloadSourcesFile("t", { force: true, lookup: found("u1", good) });
    const s = await m.reloadSourcesFile("t", { force: true, lookup: async () => { throw new Error("down"); } });
    expect(s.state).toBe("loaded");
    expect(s.state === "loaded" && s.error).toBeUndefined();
  });

  it("put.io unreachable with nothing loaded → error", async () => {
    const m = await load();
    const s = await m.reloadSourcesFile("t", { force: true, lookup: async () => { throw new Error("down"); } });
    expect(s.state).toBe("error");
  });

  it("reads at most once an hour unless forced", async () => {
    vi.useFakeTimers();
    const m = await load();
    const lookup = vi.fn(found("u1", good));
    await m.reloadSourcesFile("t", { lookup });
    vi.advanceTimersByTime(10 * 60_000);
    await m.reloadSourcesFile("t", { lookup });
    expect(lookup).toHaveBeenCalledTimes(1);
    await m.reloadSourcesFile("t", { lookup, force: true });
    expect(lookup).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(61 * 60_000);
    await m.reloadSourcesFile("t", { lookup });
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it("survives a reload of the page (cached copy)", async () => {
    const m = await load();
    await m.reloadSourcesFile("t", { force: true, lookup: found("u1", good) });
    vi.resetModules();
    const again = await load();
    expect(again.sourcesStatus()).toMatchObject({ state: "loaded", version: "1:u1" });
  });

  it("clearSourcesFile forgets everything", async () => {
    const m = await load();
    await m.reloadSourcesFile("t", { force: true, lookup: found("u1", good) });
    m.clearSourcesFile();
    expect(m.sourcesStatus()).toEqual({ state: "unknown" });
    vi.resetModules();
    expect((await load()).sourcesStatus()).toEqual({ state: "unknown" });
  });
});

/** The token hash is real async work, so give it time. */
/** Lets every promise that can settle without a timer settle (the stubbed hash resolves at once). */
const drain = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
const deferred = () => {
  let resolve!: (v: { fileID: number; updatedAt: string; text: string } | undefined) => void;
  const promise = new Promise<{ fileID: number; updatedAt: string; text: string } | undefined>((r) => { resolve = r; });
  return { promise, resolve };
};

describe("races and accounts", () => {
  let listeners: Map<string, () => void>;
  let lookup: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    // The account hash without real async work: tokens differ in their first bytes.
    vi.stubGlobal("crypto", { subtle: { digest: async (_: string, data: Uint8Array) => { const out = new Uint8Array(32); out.set(data.slice(0, 32)); return out.buffer; } } });
    listeners = new Map();
    lookup = vi.fn();
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: (e: string, l: () => void) => listeners.set(e, l),
      removeEventListener: (e: string, l: () => void) => { if (listeners.get(e) === l) listeners.delete(e); },
    });
    vi.stubGlobal("fetch", async (url: string) => {
      lookup(url);
      return new Response("", { status: 404 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("start reads with a token and not without", async () => {
    const m = await load();
    const stop = m.startSourcesFileLoader(() => "t");
    await drain();
    expect(lookup).toHaveBeenCalled(); // the same drain is long enough for a read to happen
    stop();
    lookup.mockClear();
    vi.resetModules();
    const none = await load();
    none.startSourcesFileLoader(() => undefined)();
    await drain();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("stop removes the visibility listener", async () => {
    const m = await load();
    const stop = m.startSourcesFileLoader(() => "t");
    await drain();
    expect(listeners.has("visibilitychange")).toBe(true);
    stop();
    expect(listeners.has("visibilitychange")).toBe(false);
  });

  it("a visible tab reads after an hour, not within it", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const m = await load();
    m.startSourcesFileLoader(() => "t");
    await drain();
    const first = lookup.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    now += 30 * 60_000;
    listeners.get("visibilitychange")!();
    await drain();
    expect(lookup.mock.calls.length).toBe(first);
    now += 31 * 60_000;
    listeners.get("visibilitychange")!();
    await drain();
    expect(lookup.mock.calls.length).toBeGreaterThan(first);
  });

  it("sign-out during a read leaves it unknown and never saves the old file", async () => {
    const m = await load();
    const d = deferred();
    const spy = vi.fn(() => d.promise);
    const pending = m.reloadSourcesFile("t", { force: true, lookup: spy });
    await drain();
    expect(spy).toHaveBeenCalledTimes(1); // the lookup is pending when the sign-out comes
    m.clearSourcesFile();
    d.resolve({ fileID: 1, updatedAt: "u1", text: good });
    await pending;
    expect(m.sourcesStatus()).toEqual({ state: "unknown" });
    expect(localStorage.getItem("pc.sourcesFile.v1")).toBeNull();
  });

  it("overlapping reloads make one lookup", async () => {
    const m = await load();
    const d = deferred();
    const spy = vi.fn(() => d.promise);
    const a = m.reloadSourcesFile("t", { force: true, lookup: spy });
    const b = m.reloadSourcesFile("t", { force: true, lookup: spy });
    await drain();
    d.resolve({ fileID: 1, updatedAt: "u1", text: good });
    await Promise.all([a, b]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("a read begun before sign-out does not end the next read's loading", async () => {
    const m = await load();
    const dOld = deferred();
    const dNew = deferred();
    const oldLookup = vi.fn(() => dOld.promise);
    const newLookup = vi.fn(() => dNew.promise);
    const old = m.reloadSourcesFile("a", { force: true, lookup: oldLookup });
    await drain();
    expect(oldLookup).toHaveBeenCalledTimes(1);
    m.clearSourcesFile();
    const next = m.reloadSourcesFile("b", { force: true, lookup: newLookup });
    await drain();
    expect(newLookup).toHaveBeenCalledTimes(1);
    dOld.resolve({ fileID: 1, updatedAt: "old", text: good }); // the old read ends while the new one is pending
    await old;
    const third = vi.fn(found("x", good));
    await m.reloadSourcesFile("b", { force: true, lookup: third });
    expect(third).not.toHaveBeenCalled(); // the new read still holds the loading flag
    dNew.resolve({ fileID: 2, updatedAt: "u9", text: good });
    await next;
    expect(m.sourcesVersionHeader()).toBe("2:u9");
  });

  it("another token reads at once, within the hour, and drops the old version", async () => {
    const m = await load();
    await m.reloadSourcesFile("a", { lookup: found("u1", good) });
    expect(m.sourcesVersionHeader()).toBe("1:u1");
    const d = deferred();
    const spy = vi.fn(() => d.promise);
    const pending = m.reloadSourcesFile("b", { lookup: spy });
    await drain();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(m.sourcesStatus()).toEqual({ state: "unknown" });
    expect(m.sourcesVersionHeader()).toBeUndefined();
    d.resolve({ fileID: 2, updatedAt: "u7", text: good });
    await pending;
    expect(m.sourcesVersionHeader()).toBe("2:u7");
  });

  it("the cached copy of one account isn't kept for another after a page reload", async () => {
    const m = await load();
    await m.reloadSourcesFile("a", { lookup: found("u1", good) });
    vi.resetModules();
    const again = await load();
    expect(again.sourcesStatus().state).toBe("loaded");
    const d = deferred();
    const spy = vi.fn(() => d.promise);
    const pending = again.reloadSourcesFile("b", { lookup: spy });
    await drain();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(again.sourcesVersionHeader()).toBeUndefined();
    expect(again.sourcesStatus()).toEqual({ state: "unknown" });
    d.resolve(undefined);
    expect((await pending).state).toBe("none");
  });
});
