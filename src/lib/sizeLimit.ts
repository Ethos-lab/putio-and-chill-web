/** The Smart Get size limit as a bar (the native apps' SizeLimit): every whole GB up to `MOST_GB`, then no limit (null)
 * at the end. The marks are spread evenly, so small sizes get more of the bar than big ones, and pull the handle in
 * when it's close. */

/** Where the bar locks on. */
export const SIZE_MARKS = [5, 10, 20, 40, 80];
const LEAST_GB = 1;
export const MOST_GB = 80;
/** How near a mark (as a part of the whole bar) locks on to it. */
const PULL = 0.012;

/** Sizes at evenly spaced positions, from the start of the bar; the end is no limit. */
const anchors = [LEAST_GB, ...SIZE_MARKS];
const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/** Where a limit is on the bar, from 0 to 1 (no limit: 1). */
export function sizePosition(limit: number | null): number {
  if (limit === null) return 1;
  const size = clamp(limit, LEAST_GB, MOST_GB);
  const index = Math.min(anchors.filter((a) => a <= size).length - 1, anchors.length - 2);
  return (index + (size - anchors[index]) / (anchors[index + 1] - anchors[index])) / anchors.length;
}

/** The limit at a place on the bar: a mark when it's close to one, else the nearest whole GB. */
export function sizeAt(position: number): number | null {
  const place = clamp(position, 0, 1);
  const mark = SIZE_MARKS.find((m) => Math.abs(sizePosition(m) - place) <= PULL);
  if (mark !== undefined) return mark;
  const scaled = place * anchors.length;
  const index = Math.floor(scaled);
  // Between the last mark and the end: whichever is nearer.
  if (index >= anchors.length - 1) return scaled - (anchors.length - 1) < 0.5 ? MOST_GB : null;
  return Math.round(anchors[index] + (scaled - index) * (anchors[index + 1] - anchors[index]));
}

/** One GB more; past the most, no limit. */
export function moreThan(limit: number | null): number | null {
  if (limit === null) return null;
  const next = Math.floor(limit) + 1;
  return next > MOST_GB ? null : Math.max(next, LEAST_GB);
}

/** One GB less; from no limit, the most. */
export const lessThan = (limit: number | null): number => (limit === null ? MOST_GB : clamp(Math.ceil(limit) - 1, LEAST_GB, MOST_GB));

/** "10 GB", "No limit". */
export const sizeLimitText = (limit: number | null) => (limit === null ? "No limit" : `${Number(limit.toFixed(1))} GB`);
