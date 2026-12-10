import { afterEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { FOUND_KEEP_MS, NONE_KEEP_MS, introCache, introKey, memoryIntroCache, type StoredIntroTimes } from "./introCache";

describe("intro cache", () => {
  it("keys by show, season and episode", () => { expect(introKey(1399, 1, 2)).toBe("1399-s1-e2"); });
  it("keeps a found range 30 days and none 3 days", () => {
    const c = memoryIntroCache();
    c.store({ start: 0, end: 45 }, "a", 0);
    c.store("none", "b", 0);
    expect(c.fresh("a", FOUND_KEEP_MS - 1)).toEqual({ start: 0, end: 45 });
    expect(c.fresh("a", FOUND_KEEP_MS)).toBeUndefined();
    expect(c.fresh("b", NONE_KEEP_MS - 1)).toBe("none");
    expect(c.fresh("b", NONE_KEEP_MS)).toBeUndefined();
  });
  it("prunes expired entries when storing", () => {
    let data: StoredIntroTimes = {};
    const c = introCache({ read: () => data, write: (v) => { data = v; } });
    c.store("none", "old", 0);
    c.store("none", "new", NONE_KEEP_MS + 1);
    expect(Object.keys(data)).toEqual(["new"]);
  });
});

describe("intro cache, stored garbage", () => {
  const read = (raw: unknown) => introCache({ read: () => raw as StoredIntroTimes, write: () => {} });
  it("never throws on garbage and ignores bad entries", () => {
    for (const raw of [null, 5, "x", [], [1], { a: null }, { a: 3 }, { a: { at: "x" } }, { a: { at: 0, start: "1", end: 2 } }, { a: { at: 0, start: 1 } }]) {
      expect(() => read(raw).fresh("a", 1)).not.toThrow();
      expect(read(raw).fresh("a", 1)).toBeUndefined();
    }
  });
  it("storing over garbage works", () => {
    let data: unknown = [1, 2];
    const c = introCache({ read: () => data as StoredIntroTimes, write: (v) => { data = v; } });
    c.store({ start: 1, end: 9 }, "k", 5);
    expect(c.fresh("k", 6)).toEqual({ start: 1, end: 9 });
  });
  const saved = globalThis.localStorage;
  afterEach(() => { Object.defineProperty(globalThis, "localStorage", { value: saved, configurable: true, writable: true }); });
  it("browserIntroCache reads localStorage garbage safely", async () => {
    memoryLocalStorage();
    localStorage.setItem("pc.introTimes.v1", "{not json");
    const { browserIntroCache } = await import("./introCache");
    expect(browserIntroCache.fresh("a", 0)).toBeUndefined();
  });
  it("a found entry that ends before it starts reads as none", () => {
    const c = introCache({ read: () => ({ a: { at: 0, start: 50, end: 50 }, b: { at: 0, start: 50, end: 10 } }), write: () => {} });
    expect(c.fresh("a", 1)).toBe("none");
    expect(c.fresh("b", 1)).toBe("none");
  });
});
