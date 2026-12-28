import { describe, expect, it } from "vitest";
import { lessThan, moreThan, sizeAt, sizeLimitText, sizePosition, SIZE_MARKS } from "./sizeLimit";

describe("the size bar", () => {
  it("reaches every whole GB, in order, and no limit at the end", () => {
    const reached = new Set<number | null>();
    let last = 0;
    for (let i = 0; i <= 10_000; i++) {
      const limit = sizeAt(i / 10_000);
      reached.add(limit);
      const size = limit ?? Infinity;
      expect(size).toBeGreaterThanOrEqual(last);
      last = size;
    }
    // The ones beside a mark are pulled on to it: − and + reach those.
    expect(reached.has(null)).toBe(true);
    for (const size of [1, 2, 3, 4, 5, 7, 10, 15, 20, 30, 40, 60, 80]) expect(reached.has(size), `${size} GB`).toBe(true);
  });
  it("puts a size back where it came from", () => {
    for (const limit of [1, 2, 5, 7, 10, 13, 20, 33, 40, 61, 80, null]) expect(sizeAt(sizePosition(limit))).toBe(limit);
  });
  it("locks on to a mark that's close", () => {
    for (const mark of SIZE_MARKS) {
      expect(sizeAt(sizePosition(mark) + 0.01)).toBe(mark);
      expect(sizeAt(sizePosition(mark) - 0.01)).toBe(mark);
    }
  });
  it("goes one GB at a time with − and +, through no limit and back", () => {
    let limit: number | null = 1;
    const seen: (number | null)[] = [limit];
    while (limit !== null) { limit = moreThan(limit); seen.push(limit); }
    expect(seen).toEqual([...Array.from({ length: 80 }, (_, i) => i + 1), null]);
    expect(moreThan(null)).toBeNull();
    expect(lessThan(null)).toBe(80);
    expect(lessThan(1)).toBe(1);
    expect([moreThan(7.5), lessThan(7.5)]).toEqual([8, 7]);
    expect(lessThan(500)).toBe(80);
  });
  it("names it", () => {
    expect([sizeLimitText(10), sizeLimitText(7.5), sizeLimitText(null)]).toEqual(["10 GB", "7.5 GB", "No limit"]);
  });
});
