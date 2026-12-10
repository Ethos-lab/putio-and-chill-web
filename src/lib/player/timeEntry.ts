/** Typed times for Go to Time, as native's TimeEntry. */
export const TIME_ENTRY_HINT = "Type a time like 1:05:30, or 45 for 45 minutes.";

const NUMBER = /^\d{1,9}$/;
const UNITS = /^(?:(\d{1,9})h)?(?:\s*(\d{1,9})m)?(?:\s*(\d{1,9})s)?$/;

export function timeEntrySeconds(text: string): number | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  if (t.includes(":")) {
    const parts = t.split(":");
    if (parts.length < 2 || parts.length > 3 || !parts.every((p) => NUMBER.test(p))) return undefined;
    const n = parts.map(Number);
    const [h, m, s] = n.length === 3 ? n : [0, n[0], n[1]];
    if (s >= 60 || (n.length === 3 && m >= 60)) return undefined;
    return h * 3600 + m * 60 + s;
  }
  if (NUMBER.test(t)) return Number(t) * 60;
  const units = UNITS.exec(t);
  if (!units || (units[1] === undefined && units[2] === undefined && units[3] === undefined)) return undefined;
  // "1h5m" and "1h 5m": the pattern allows spaces only between units, never inside one.
  const [h, m, s] = [units[1], units[2], units[3]].map((v) => Number(v ?? 0));
  return h * 3600 + m * 60 + s;
}

/** Where a seek to `seconds` lands: 0 at the least, and 1 s before the end once the running time is known. Before
 * it's known the time is kept as asked and the video clamps it. */
export function seekTarget(seconds: number, duration: number): number {
  const target = Math.max(0, seconds);
  return Number.isFinite(duration) && duration > 0 ? Math.min(target, Math.max(0, duration - 1)) : target;
}
