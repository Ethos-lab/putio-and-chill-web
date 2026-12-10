import { describe, expect, it } from "vitest";
import { deviceSave, mergePosition, putioRead, type Position } from "./positions";
import { creditsLength, markAfter, reachedWatched, watchedThreshold } from "./watched";

describe("watched point (native Watched.threshold)", () => {
  it.each([[300, 270], [1320, 1188], [3600, 3240], [7200, 6600], [120, 100]])("%d s → %d s", (duration, point) => {
    expect(watchedThreshold(duration)).toBe(point);
  });
  it("49 of 52 minutes is watched", () => {
    expect(reachedWatched(49 * 60, 52 * 60)).toBe(true);
  });
  it.each([[6480, 6480], [3000, 6600], [7198, 6600], [6900, 6600], [4320, 6600], [5759, 6600], [5760, 5760], [6120, 6120]])(
    "a credits start at %d on 7200 → %d", (start, point) => {
      expect(watchedThreshold(7200, start)).toBe(point);
    });
  it("unknown length is never watched", () => {
    expect(watchedThreshold(0)).toBe(Infinity);
    expect(reachedWatched(100, undefined)).toBe(false);
    expect(reachedWatched(5000, 0)).toBe(false);
    expect(reachedWatched(5000, Number.NaN)).toBe(false);
  });
  it("episode estimate", () => {
    expect(creditsLength(1500, true)).toBe(52.5);
    expect(creditsLength(600, true)).toBe(30);
    expect(creditsLength(3600, true)).toBe(90);
    expect(creditsLength(1320)).toBe(33);
  });
});

describe("markAfter (newest wins with positions)", () => {
  const synced = (seconds: number, at: number): Position => ({ seconds, at, source: "device", watchedAt: at, pending: false });
  const after = (mark: number | undefined, previous: Position | undefined, incoming: Position) =>
    markAfter(mark, previous, mergePosition(previous, incoming), incoming);

  it("a rewatch saved here (started) takes the mark away; a few seconds in doesn't", () => {
    expect(after(100, synced(0, 100), deviceSave(600, 200))).toBeUndefined();
    expect(after(100, synced(0, 100), deviceSave(12, 200))).toBe(100);
  });

  it("put.io's 0 read after the mark keeps it watched", () => {
    expect(after(100, synced(0, 100), putioRead(0, 200))).toBe(100);
  });

  it("a later started position from put.io (a rewatch elsewhere) takes it away; an older read doesn't", () => {
    expect(after(100, synced(0, 100), putioRead(900, 200, 200))).toBeUndefined();
    expect(after(100, synced(0, 100), putioRead(900, 50, 50))).toBe(100);
  });

  it("a reset put.io hasn't got yet isn't undone by its old position", () => {
    expect(after(100, deviceSave(0, 100), putioRead(1250, 200))).toBe(100);
  });

  it("put.io's 0 replacing an older started position: finished elsewhere, watched at the read", () => {
    expect(after(undefined, synced(1250, 100), putioRead(0, 200))).toBe(200);
    // Not when ours is newer, or still on its way to put.io.
    expect(after(undefined, synced(1250, 300), putioRead(0, 200))).toBeUndefined();
    expect(after(undefined, deviceSave(1250, 100), putioRead(0, 200))).toBeUndefined();
    // Nor when what it replaces was barely started.
    expect(after(undefined, synced(10, 100), putioRead(0, 200))).toBeUndefined();
  });
});
