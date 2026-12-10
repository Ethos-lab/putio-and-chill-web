import { describe, expect, it } from "vitest";
import { BigID, canonicalJSON, fileDate, fromBase64, parseFileDate, parseJSONKeepingIDs, toBase64 } from "./profileJSON";

const t0 = 1_800_000_000_000;

describe("canonicalJSON", () => {
  it("sorts keys at every level, leaves out undefined and keeps slashes", () => {
    expect(canonicalJSON({ b: 1, a: { "100": 1, "42": 2 }, u: undefined, s: "a/b" })).toBe('{"a":{"100":1,"42":2},"b":1,"s":"a/b"}');
  });
  it("sorts by UTF-16 code unit", () => {
    expect(canonicalJSON({ "\u{1F600}": 1, "～": 2, B: 3, a: 4 })).toBe('{"B":3,"a":4,"\u{1F600}":1,"～":2}');
  });
  it("keeps null, arrays and nesting without whitespace", () => {
    expect(canonicalJSON({ n: null, l: [1, { z: 1, y: [] }, "x"], t: true })).toBe('{"l":[1,{"y":[],"z":1},"x"],"n":null,"t":true}');
  });
  it("refuses numbers JSON can't write", () => {
    expect(() => canonicalJSON({ n: Number.NaN })).toThrow();
  });
  it("writes an own __proto__ key like any other", () => {
    expect(canonicalJSON(JSON.parse('{"__proto__":{"a":1},"b":2}'))).toBe('{"__proto__":{"a":1},"b":2}');
  });
});

describe("file dates", () => {
  it("writes three fraction digits in UTC", () => {
    expect(fileDate(t0)).toBe("2027-01-15T08:00:00.000Z");
    expect(fileDate(-250)).toBe("1969-12-31T23:59:59.750Z");
    expect(fileDate(t0 + 0.4)).toBe("2027-01-15T08:00:00.000Z");
    expect(fileDate(t0 + 999.6)).toBe("2027-01-15T08:00:01.000Z");
  });
  it("reads other forms", () => {
    expect(parseFileDate("2027-01-15T08:00:00Z")).toBe(t0);
    expect(parseFileDate("2027-01-15T08:00:00.5Z")).toBe(t0 + 500);
    expect(parseFileDate("2027-01-15T08:00:00.123456Z")).toBe(t0 + 123);
    expect(parseFileDate("2027-01-15T08:00:00.9996Z")).toBe(t0 + 1000);
    expect(parseFileDate("2027-01-15T10:00:00.250+02:00")).toBe(t0 + 250);
    expect(parseFileDate("2027-01-15T06:30:00-01:30")).toBe(t0);
  });
  it("refuses what isn't a date", () => {
    expect(parseFileDate("2027-01-15T08:00:00.Z")).toBeUndefined();
    expect(parseFileDate("yesterday")).toBeUndefined();
    expect(parseFileDate("2027-02-30T08:00:00Z")).toBeUndefined();
    expect(parseFileDate("2027-01-15T25:00:00Z")).toBeUndefined();
    expect(parseFileDate("2027-01-15T08:00:00")).toBeUndefined();
    expect(parseFileDate("2027-01-15 08:00:00Z")).toBeUndefined();
  });
  it("round-trips 1000 random times, and any .SSS text reads back to itself", () => {
    let seed = 42;
    const next = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (let i = 0; i < 1000; i++) {
      const ms = Math.floor(next() * 4_102_444_800_000);
      expect(parseFileDate(fileDate(ms))).toBe(ms);
      const text = fileDate(ms).slice(0, -4) + String(Math.floor(next() * 1000)).padStart(3, "0") + "Z";
      expect(fileDate(parseFileDate(text)!)).toBe(text);
    }
  });
});

describe("base64", () => {
  const bytes = Uint8Array.from({ length: 16 }, (_, i) => i);
  it("writes standard base64 with padding", () => {
    expect(toBase64(bytes)).toBe("AAECAwQFBgcICQoLDA0ODw==");
    expect(toBase64(new Uint8Array())).toBe("");
  });
  it("reads it back", () => {
    expect(fromBase64("AAECAwQFBgcICQoLDA0ODw==")).toEqual(bytes);
    expect(fromBase64("")).toEqual(new Uint8Array());
  });
  it("refuses anything else", () => {
    expect(fromBase64("not base64!")).toBeUndefined();
    expect(fromBase64("AAECAwQFBgcICQoLDA0ODw")).toBeUndefined();
    expect(fromBase64("AAEC-wQF")).toBeUndefined();
    expect(fromBase64("AA==AA==")).toBeUndefined();
  });
});

describe("big ids", () => {
  it("keeps integer literals outside the safe range exactly", () => {
    const v = parseJSONKeepingIDs('{"a":-3752880144382101901,"b":12,"c":"-3752880144382101901","d":[9007199254740993,1.5e300]}') as Record<string, unknown>;
    expect(v.a).toEqual(new BigID("-3752880144382101901"));
    expect(v.b).toBe(12);
    expect(v.c).toBe("-3752880144382101901");
    expect((v.d as unknown[])[0]).toEqual(new BigID("9007199254740993"));
    expect((v.d as unknown[])[1]).toBe(1.5e300);
  });
  it("leaves numbers inside strings and escaped quotes alone", () => {
    const v = parseJSONKeepingIDs('{"x":"say \\"12345678901234567890\\"","y":-1}') as Record<string, unknown>;
    expect(v.x).toBe('say "12345678901234567890"');
    expect(v.y).toBe(-1);
  });
  it("writes a BigID as its digits", () => {
    expect(canonicalJSON({ b: new BigID("-3752880144382101901"), a: 1 })).toBe('{"a":1,"b":-3752880144382101901}');
  });
});
