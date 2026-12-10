/** Watch positions: one record per file, merged so the newest value wins. The rules match the native apps exactly,
 * so every device settles on the same position. put.io's start-from is the shared copy (the main profile's); a save
 * made here stays pending until put.io has it. Another device's position comes from the profile's file or its watch
 * log. */
export interface Position {
  seconds: number;
  /** When this value was known to be true (ms since 1970). */
  at: number;
  source: "device" | "putio" | "otherDevice";
  /** When it was last watched anywhere, for Continue Watching's order; undefined when unknown. */
  watchedAt?: number;
  /** Saved here; put.io doesn't have it yet. */
  pending: boolean;
}

/** A position saved on this device just now. */
export const deviceSave = (seconds: number, at: number): Position => ({ seconds, at, source: "device", watchedAt: at, pending: true });

/** A position read from put.io; `at` is when the read started. */
export const putioRead = (seconds: number, at: number, watchedAt?: number): Position => ({ seconds, at, source: "putio", watchedAt, pending: false });

/** Another device's position (a profile file or a watch log play): the newer `at` wins, watchedAt the later. */
export const otherDevicePosition = (seconds: number, at: number, watchedAt?: number): Position => ({ seconds, at, source: "otherDevice", watchedAt, pending: false });

export const latest = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));

export function mergePosition(current: Position | undefined, incoming: Position): Position {
  if (!current) return incoming;
  if (incoming.source === "device") return { ...incoming, watchedAt: incoming.at };
  if (incoming.source === "otherDevice") return { ...(incoming.at > current.at ? incoming : current), watchedAt: latest(current.watchedAt, incoming.watchedAt) };
  // put.io has what we have: it's confirmed.
  if (incoming.seconds === current.seconds) return { ...current, pending: false, at: Math.max(current.at, incoming.at) };
  // put.io hasn't got our newer value yet, or we saved after the read began.
  if (current.pending || current.at >= incoming.at) return current;
  return { ...incoming, watchedAt: latest(current.watchedAt, incoming.watchedAt) };
}

export const samePosition = (a: Position | undefined, b: Position) =>
  a !== undefined && a.seconds === b.seconds && a.at === b.at && a.source === b.source && a.watchedAt === b.watchedAt && a.pending === b.pending;

/** When a position was last watched: its watchedAt, else when it was known (only for a started one). */
export const lastWatched = (p: Position | undefined): number | undefined =>
  p?.watchedAt ?? (p && p.seconds > 0 ? p.at : undefined);

/** Keep one version: the position a new copy takes from the old one it replaces, pending so put.io gets it. Nothing
 * when the old copy was never started, or the new one was watched at or after it. */
export function carriedPosition(old: Position | undefined, current: Position | undefined, now: number): Position | undefined {
  if (!old || old.seconds <= 0) return undefined;
  const when = old.watchedAt ?? old.at;
  const mine = lastWatched(current);
  if (mine !== undefined && mine >= when) return undefined;
  return { seconds: old.seconds, at: now, source: "device", watchedAt: when, pending: true };
}
