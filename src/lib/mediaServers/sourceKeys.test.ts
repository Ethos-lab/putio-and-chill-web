import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { resetSourceKeys, SourceKeys, sourceKeys } from "./sourceKeys";

describe("source keys", () => {
  let store: Map<string, string>;
  beforeEach(() => { store = memoryLocalStorage(); });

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
    b.remember(-416243176945, "-852466026382952");
    expect(JSON.parse(store.get("t.keys")!)).toEqual({ "-1832461007999074": "-3752880144382101901", "-416243176945": "-852466026382952" });
    expect(b.fileKey(-1832461007999074)).toBe("-3752880144382101901");
  });
  it("finds an id another tab learned after this one loaded", () => {
    const a = new SourceKeys("t.keys");
    new SourceKeys("t.keys").remember(-416243176945, "-852466026382952");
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
});
