/** When a video counts as watched, and how a position change moves its watched mark. The rules match the native
 * apps, so every device agrees on what's finished. A mark is when it was watched (ms since 1970). */
import { mergePosition, type Position } from "./positions";

/** A position this far in counts as started (Continue Watching, resume). */
export const STARTED_SECONDS = 30;

/** Seconds before the end the credits are assumed to start (native NextUp.creditsLength). Movies: 2.5%, 20-60 s.
 * Episodes: 3.5%, 30-90 s. */
export function creditsLength(duration: number, isEpisode = false): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (isEpisode) return Math.min(90, Math.max(30, (duration * 35) / 1000));
  return Math.min(60, Math.max(20, duration * 0.025));
}

/** A credits start between half the running time and 5 s before the end. */
export function isPlausibleCredits(start: number, duration: number): boolean {
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return false;
  return start >= duration * 0.5 && start <= duration - 5;
}

/** The earliest a found credits start counts towards watched, as a share of the running time. */
export const WATCHED_CREDITS_SHARE = 0.8;

/** Where a video becomes watched (native Watched.threshold): its last 10%, at most its last 10 minutes, never less
 * than a short video's credits; a found credits start (never the estimate) at 80% or later lowers it. */
export function watchedThreshold(duration: number, creditsStart?: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return Infinity;
  const usual = duration - Math.max(creditsLength(duration), Math.min(duration * 0.1, 600));
  if (creditsStart !== undefined && creditsStart >= duration * WATCHED_CREDITS_SHARE && isPlausibleCredits(creditsStart, duration)) {
    return Math.min(usual, creditsStart);
  }
  return usual;
}

export const reachedWatched = (position: number, duration: number | undefined, creditsStart?: number) =>
  duration !== undefined && position >= watchedThreshold(duration, creditsStart);

/** The mark after `incoming` was merged into `previous` (giving `merged`). Newest wins: a started position saved
 * after the mark (a rewatch here, or one put.io reports from another device) takes it away; put.io's 0 never does
 * (that's the reset made on finishing). put.io's 0 replacing a started position means it was finished elsewhere. */
export function markAfter(mark: number | undefined, previous: Position | undefined, merged: Position, incoming: Position): number | undefined {
  // The merge kept what we had (an older read, or a save put.io hasn't got yet), or nothing moved.
  if (merged.seconds !== incoming.seconds || previous?.seconds === incoming.seconds) return mark;
  if (incoming.source === "device") return incoming.seconds >= STARTED_SECONDS ? undefined : mark;
  if (incoming.seconds >= STARTED_SECONDS) return mark !== undefined && incoming.at > mark ? undefined : mark;
  if (incoming.seconds === 0 && previous && previous.seconds >= STARTED_SECONDS) return incoming.at;
  return mark;
}

/** Another device's position and whether it was finished there (`finishedAt`, native's), against this file's
 * position and mark (native's `WatchProgress.merged`): a peek at a watched file (under 30 s, not finished) changes
 * nothing (`position` is the current one, undefined when there is none); otherwise the newer `at` wins, and its watched state with it. */
export function mergeOtherDevice(current: Position | undefined, mark: number | undefined, incoming: Position, finishedAt?: number): { position: Position | undefined; mark: number | undefined } {
  // Nothing changes, not even a position where there was none.
  if (mark !== undefined && finishedAt === undefined && incoming.seconds < STARTED_SECONDS) return { position: current, mark };
  const wins = !current || incoming.at > current.at;
  return { position: mergePosition(current, incoming), mark: wins ? finishedAt : mark };
}
