import { describe, expect, it } from "vitest";
import type { Release } from "../api/sources/types";
import { andHigher, inResolutions, lowestResolutions, resolutionsIn, toggleResolution } from "./versionFilter";

const release = (resolution: number) => ({ name: `X.${resolution}`, parsed: { resolution } }) as unknown as Release;
const found = [2160, 1080, 1080, 720, 0].map(release);
const sizes = (list: Release[]) => list.map((r) => r.parsed.resolution);

describe("the Versions list's resolutions", () => {
  it("opens with a resolution and everything above it", () => {
    expect([...andHigher(1080)]).toEqual([4320, 2160, 1080]);
    expect(sizes(inResolutions(found, andHigher(1080)))).toEqual([2160, 1080, 1080]);
    expect([...andHigher(4320)]).toEqual([4320]);
  });
  it("shows all, unknown ones too, for All and an older 480p", () => {
    for (const lowest of [null, 480]) expect(inResolutions(found, andHigher(lowest))).toHaveLength(5);
  });
  it("offers only the resolutions found, best first", () => {
    expect(resolutionsIn(found)).toEqual([2160, 1080, 720]);
  });
  it("adds and takes away one at a time", () => {
    const available = resolutionsIn(found);
    const both = toggleResolution(new Set([2160]), 720, available);
    expect(sizes(inResolutions(found, both))).toEqual([2160, 720]);
    expect([...toggleResolution(both, 2160, available)]).toEqual([720]);
  });
  it("shows all again once nothing picked has a version", () => {
    // 8K is still picked from Settings, but there is none.
    expect(toggleResolution(new Set([4320, 2160]), 2160, [2160, 1080]).size).toBe(0);
  });
  it("says each choice as a resolution and higher", () => {
    expect(lowestResolutions.map((c) => c.label)).toEqual(["All", "720p and higher", "1080p and higher", "4K and higher", "8K only"]);
  });
});
