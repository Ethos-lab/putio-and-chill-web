import { beforeEach, describe, expect, it, vi } from "vitest";

function storage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

beforeEach(() => { vi.resetModules(); storage(); });

describe("settings", () => {
  it("keeps saved sources by id and enabled, dropping chill and names", async () => {
    storage({ "pc.settings.v1": JSON.stringify({ sources: [{ id: "chill", name: "chill", enabled: true }, { id: "yts", name: "YTS", enabled: false }] }) });
    const { loadSettings } = await import("./settings");
    expect(loadSettings().sources).toEqual([{ id: "yts", enabled: false }]);
  });

  it("defaults to no saved sources, every source on, and keepOneVersion", async () => {
    const { loadSettings, isSourceOn } = await import("./settings");
    expect(loadSettings().sources).toEqual([]);
    expect(isSourceOn(loadSettings(), "anything")).toBe(true);
    expect(loadSettings().keepOneVersion).toBe(true);
  });

  it("setSourceOn turns one off and on, and saves it", async () => {
    const { loadSettings, isSourceOn, setSourceOn } = await import("./settings");
    setSourceOn("x", false);
    expect(isSourceOn(loadSettings(), "x")).toBe(false);
    expect(JSON.parse(localStorage.getItem("pc.settings.v1")!).sources).toEqual([{ id: "x", enabled: false }]);
    setSourceOn("x", true);
    expect(isSourceOn(loadSettings(), "x")).toBe(true);
  });
});
