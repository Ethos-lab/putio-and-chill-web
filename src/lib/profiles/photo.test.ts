import { describe, expect, it } from "vitest";
import { centreSquare, encodeWithin, PHOTO_SIZE } from "./photo";

describe("centreSquare", () => {
  it("is the largest square from the middle of the picture", () => {
    expect(PHOTO_SIZE).toBe(512);
    expect(centreSquare(1200, 800)).toEqual({ sx: 200, sy: 0, size: 800 });
    expect(centreSquare(800, 1200)).toEqual({ sx: 0, sy: 200, size: 800 });
    expect(centreSquare(512, 512)).toEqual({ sx: 0, sy: 0, size: 512 });
  });
});

describe("encodeWithin", () => {
  const blob = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });

  it("is JPEG at 0.85 when that's 2 MB or less", async () => {
    const asked: number[] = [];
    const out = await encodeWithin(async (q) => { asked.push(q); return blob(1_000); });
    expect(asked).toEqual([0.85]);
    expect(out?.size).toBe(1_000);
  });

  it("tries 0.7 when 0.85 is over 2 MB", async () => {
    const asked: number[] = [];
    const out = await encodeWithin(async (q) => { asked.push(q); return blob(q === 0.85 ? 2_000_001 : 2_000_000); });
    expect(asked).toEqual([0.85, 0.7]);
    expect(out?.size).toBe(2_000_000);
  });

  it("is nothing when 0.7 is still too big, or the picture can't be encoded", async () => {
    const asked: number[] = [];
    expect(await encodeWithin(async (q) => { asked.push(q); return blob(2_500_000); })).toBeUndefined();
    expect(asked).toEqual([0.85, 0.7]);
    expect(await encodeWithin(async () => undefined)).toBeUndefined();
  });
});
