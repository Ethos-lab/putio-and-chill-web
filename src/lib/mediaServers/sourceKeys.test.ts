import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../testStorage";
import { SourceKeys } from "./sourceKeys";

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
});
