// ebml.test.ts
import { describe, expect, it } from "vitest";
import { children, readHeader, readUint } from "./ebml";

describe("EBML", () => {
  it("reads IDs with their marker and sizes without it", () => {
    const b = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 1, 2, 3, 4]);
    expect(readHeader(b, 0)).toEqual({ id: 0x1a45dfa3, headerStart: 0, dataStart: 5, size: 4, end: 9 });
    expect(readUint(b, 5, 4)).toBe(0x01020304);
  });
  it("reads an 8-byte size and an unknown size", () => {
    expect(readHeader(Uint8Array.from([0xb6, 0x01, 0, 0, 0, 0, 0, 0, 3]), 0)?.size).toBe(3);
    expect(readHeader(Uint8Array.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0))
      .toMatchObject({ id: 0x18538067, size: undefined, end: undefined });
    expect(readHeader(Uint8Array.from([0xb6, 0xff]), 0)).toMatchObject({ size: undefined });
  });
  it("refuses a zero byte and a header cut off", () => {
    expect(readHeader(Uint8Array.from([0x00, 0x81]), 0)).toBeUndefined();
    expect(readHeader(Uint8Array.from([0x1a, 0x45]), 0)).toBeUndefined();
  });
  it("walks children and stops at the buffer's end", () => {
    const b = Uint8Array.from([0x91, 0x81, 5, 0x92, 0x81, 6, 0x80, 0x88, 1]);
    expect([...children(b, 0, b.length)].map((e) => e.id)).toEqual([0x91, 0x92, 0x80]);
  });
  it("reads at most 8 bytes as an integer", () => {
    expect(readUint(new Uint8Array(20).fill(0xff), 0, 20)).toBe(readUint(new Uint8Array(20).fill(0xff), 0, 8));
  });
  it("clamps a child that runs past its parent's end", () => {
    const b = Uint8Array.from([0x91, 0x84, 1, 2, 3, 4, 0x92, 0x81, 9]);
    const found = [...children(b, 0, 4)];
    expect(found).toHaveLength(1);
    expect(found[0].end).toBe(4);
  });
});
