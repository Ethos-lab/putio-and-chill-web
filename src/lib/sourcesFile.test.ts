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

afterEach(() => vi.useRealTimers());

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
    vi.resetModules();
    expect((await load()).sourcesStatus().state).not.toBe("loaded");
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

describe("startSourcesFileLoader", () => {
  it("returns a stop function and reads nothing without a token", async () => {
    const m = await load();
    const stop = m.startSourcesFileLoader(() => undefined);
    expect(typeof stop).toBe("function");
    stop();
  });
});
