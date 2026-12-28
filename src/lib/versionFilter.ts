/** Which resolutions the Versions list shows: any number of them, or all (an empty set). It opens with the lowest one
 * picked in Settings and everything above it (the native apps' VersionsModel). */
import type { Release } from "../api/sources/types";

const RESOLUTIONS = [4320, 2160, 1080, 720, 480];

/** Settings → "Versions list shows": the lowest resolution listed; null = all. */
export const lowestResolutions: { value: number | null; label: string }[] = [
  { value: null, label: "All" }, { value: 720, label: "720p and higher" }, { value: 1080, label: "1080p and higher" },
  { value: 2160, label: "4K and higher" }, { value: 4320, label: "8K only" },
];

/** What the list opens with. The lowest there is (480p, from an older setting) is the same as all. */
export const andHigher = (lowest: number | null): ReadonlySet<number> =>
  new Set(lowest === null || lowest <= 480 ? [] : RESOLUTIONS.filter((r) => r >= lowest));

/** The resolutions there is a version in, best first. */
export const resolutionsIn = (releases: Release[]): number[] =>
  [...new Set(releases.map((r) => r.parsed.resolution).filter((r) => r > 0))].sort((a, b) => b - a);

/** Adds or takes away one resolution. Taking away the last one there is anything in shows all again. */
export function toggleResolution(picked: ReadonlySet<number>, resolution: number, available: number[]): ReadonlySet<number> {
  const next = new Set(picked);
  if (!next.delete(resolution)) next.add(resolution);
  return available.some((r) => next.has(r)) ? next : new Set();
}

export const inResolutions = (releases: Release[], picked: ReadonlySet<number>): Release[] =>
  (picked.size ? releases.filter((r) => picked.has(r.parsed.resolution)) : releases);
