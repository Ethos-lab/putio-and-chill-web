import { describe, expect, it } from "vitest";
import { driftDelaySeconds, driftSeconds, posterColumns, WALL_COLUMNS } from "./PosterWall";

describe("the poster wall", () => {
  const paths = Array.from({ length: 20 }, (_, i) => `/p${i}.jpg`);
  it("5 columns, each its posters twice over so the drift loops without a seam", () => {
    const columns = posterColumns(paths, WALL_COLUMNS);
    expect(columns).toHaveLength(5);
    for (const column of columns) {
      const half = column.length / 2;
      expect(column.slice(0, half)).toEqual(column.slice(half));
    }
  });
  it("as native: consecutive posters per column, wrapping around, at least 6 each", () => {
    const columns = posterColumns(paths, WALL_COLUMNS);
    expect(columns[0]!.slice(0, 6)).toEqual(["/p0.jpg", "/p1.jpg", "/p2.jpg", "/p3.jpg", "/p4.jpg", "/p5.jpg"]);
    expect(columns[1]![0]).toBe("/p6.jpg");
    expect(columns[4]!.slice(0, 6)).toEqual(["/p4.jpg", "/p5.jpg", "/p6.jpg", "/p7.jpg", "/p8.jpg", "/p9.jpg"]);
  });
  it("a few posters still fill every column; none: no columns", () => {
    expect(posterColumns(["/a.jpg", "/b.jpg"], 5).every((c) => c.length === 12)).toBe(true);
    expect(posterColumns([], 5)).toEqual([]);
  });
  it("each column drifts over 90–140 s, no two the same", () => {
    const seconds = Array.from({ length: WALL_COLUMNS }, (_, i) => driftSeconds(i));
    expect(seconds.every((s) => s >= 90 && s <= 140)).toBe(true);
    expect(new Set(seconds).size).toBe(WALL_COLUMNS);
  });
  it("columns start at different points of their loop, as native staggers them (a negative delay)", () => {
    const delays = Array.from({ length: WALL_COLUMNS }, (_, i) => driftDelaySeconds(i));
    expect(delays[0]).toBe(0);
    delays.forEach((d, i) => { expect(d).toBeLessThanOrEqual(0); expect(-d).toBeLessThan(driftSeconds(i)); });
    expect(new Set(delays).size).toBe(WALL_COLUMNS);
  });
});
