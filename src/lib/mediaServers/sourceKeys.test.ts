import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { resetSourceKeys, SourceKeys, sourceKeys } from "./sourceKeys";

describe("source keys", () => {
  let store: Map<string, string>;
  beforeEach(() => { store = memoryLocalStorage(); resetSourceKeys(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("put.io ids are their own digits", () => {
    const k = new SourceKeys("t.keys");
    expect(k.fileKey(123)).toBe("123");
    expect(k.idOf("123")).toBe(123);
    expect(k.idOf("+7")).toBe(7);
  });
  it("native digits map to the web id and back, and are kept", () => {
    const k = new SourceKeys("t.keys");
    expect(k.idOf("-3752880144382101901")).toBe(-1832461007999074);
    expect(k.fileKey(-1832461007999074)).toBe("-3752880144382101901");
    k.flush();
    expect(new SourceKeys("t.keys").fileKey(-1832461007999074)).toBe("-3752880144382101901");
    expect(JSON.parse(store.get("t.keys")!)).toEqual({ "-1832461007999074": "-3752880144382101901" });
  });
  it("refuses what isn't a whole number in Int64", () => {
    const k = new SourceKeys("t.keys");
    for (const bad of ["", "x", "1.5", "9223372036854775808", "-9223372036854775809", "12345678901234567890"]) expect(k.idOf(bad)).toBeUndefined();
  });
  it("an unsafe positive number isn't a media-server id", () => {
    expect(new SourceKeys("t.keys").idOf("9007199254740993")).toBeUndefined();
  });
  it("a native id in the safe range is still native: shifted and kept", () => {
    const k = new SourceKeys("t.keys");
    expect(k.idOf("-852466026382952")).toBe(-416243176945);
    expect(k.fileKey(-416243176945)).toBe("-852466026382952");
    k.flush();
    expect(JSON.parse(store.get("t.keys")!)).toEqual({ "-416243176945": "-852466026382952" });
  });
  it("every negative number is native's: even a small one", () => {
    expect(new SourceKeys("t.keys").idOf("-42")).toBe(-1);
    expect(new SourceKeys("t.keys").idOf("-0")).toBe(0);
  });
  it("keeps what another tab learned meanwhile", () => {
    const a = new SourceKeys("t.keys");
    const b = new SourceKeys("t.keys");
    a.remember(-1832461007999074, "-3752880144382101901");
    a.flush();
    b.remember(-416243176945, "-852466026382952");
    b.flush();
    expect(JSON.parse(store.get("t.keys")!)).toEqual({ "-1832461007999074": "-3752880144382101901", "-416243176945": "-852466026382952" });
    expect(b.fileKey(-1832461007999074)).toBe("-3752880144382101901");
  });
  it("finds an id another tab learned after this one loaded", () => {
    const a = new SourceKeys("t.keys");
    new SourceKeys("t.keys").rememberAll([[-416243176945, "-852466026382952"]]);
    expect(a.fileKey(-416243176945)).toBe("-852466026382952");
  });
  it("resetSourceKeys reads the shared map from storage again", () => {
    store.set("pc.sourceKeys.v1", JSON.stringify({ "-416243176945": "-852466026382952" }));
    resetSourceKeys();
    expect(sourceKeys.fileKey(-416243176945)).toBe("-852466026382952");
    store.clear();
    resetSourceKeys();
    expect(sourceKeys.fileKey(-416243176945)).toBe("-416243176945");
  });
  it("20 000 ids are written to storage once", () => {
    const setItem = vi.spyOn(localStorage, "setItem");
    const k = new SourceKeys("t.keys");
    const entries: [number, string][] = [];
    for (let i = 1; i <= 20_000; i++) entries.push([-i, String(-i * 2048)]);
    k.rememberAll(entries);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(Object.keys(JSON.parse(store.get("t.keys")!))).toHaveLength(20_000);
    expect(k.fileKey(-20_000)).toBe("-40960000");
  });
  it("remember keeps ids in memory and writes them once, a moment later or on flush", () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(localStorage, "setItem");
    const k = new SourceKeys("t.keys");
    for (let i = 1; i <= 20_000; i++) k.remember(-i, String(-i * 2048));
    expect(setItem).not.toHaveBeenCalled();
    expect(k.fileKey(-7)).toBe("-14336");
    vi.runAllTimers();
    expect(setItem).toHaveBeenCalledTimes(1);
    k.remember(-20_001, "-40962048");
    k.flush();
    expect(setItem).toHaveBeenCalledTimes(2);
    vi.runAllTimers();
    expect(setItem).toHaveBeenCalledTimes(2);
  });
  it("a write merges with what another tab stored, once", () => {
    const setItem = vi.spyOn(localStorage, "setItem");
    const a = new SourceKeys("t.keys");
    store.set("t.keys", JSON.stringify({ "-1": "-2048" }));
    a.rememberAll([[-2, "-4096"], [-3, "-6144"]]);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.get("t.keys")!)).toEqual({ "-1": "-2048", "-2": "-4096", "-3": "-6144" });
  });
  it("a miss can't wipe what was learned when storage is blocked", () => {
    const k = new SourceKeys("t.keys");
    k.remember(-1832461007999074, "-3752880144382101901");
    vi.spyOn(localStorage, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(k.fileKey(-416243176945)).toBe("-416243176945");
    expect(k.fileKey(-1832461007999074)).toBe("-3752880144382101901");
  });
  it("a miss can't wipe what was learned when storage lost it", () => {
    const k = new SourceKeys("t.keys");
    k.rememberAll([[-1832461007999074, "-3752880144382101901"]]);
    store.set("t.keys", JSON.stringify({ "-1": "-2048" }));
    expect(k.fileKey(-416243176945)).toBe("-416243176945");
    expect(k.fileKey(-1832461007999074)).toBe("-3752880144382101901");
    expect(k.fileKey(-1)).toBe("-2048");
  });
  it("anything else stored reads as no ids", () => {
    for (const bad of ["null", "[1]", "5", '{"-1":7,"-2":"-4096"}']) {
      store.set("t.keys", bad);
      expect(new SourceKeys("t.keys").fileKey(-1)).toBe("-1");
      expect(new SourceKeys("t.keys").fileKey(-3)).toBe("-3");
    }
    expect(new SourceKeys("t.keys").fileKey(-2)).toBe("-4096");
  });
});
