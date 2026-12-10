/** When "How was it?" is asked (native RatingAsk): whether a play reached watched, what a close asks or holds, and
 * how long a held episode waits for the next one. */
import { watchedThreshold } from "../watched";

export const HOLD_MAX_MS = 1_800_000;
export interface RatingTitle { key: string; titleLine: string; profileID: string; tmdbID: number; kind: "movie" | "tv"; season?: number; episode?: number }

export function reachedWatchedThisPlay(p: { sawWatched: boolean; position: number; duration: number; creditsStart?: number; startedAt: number; watchedBefore: boolean }): boolean {
  const threshold = watchedThreshold(p.duration, p.creditsStart);
  const known = Number.isFinite(threshold);
  const reached = p.sawWatched || (known && Number.isFinite(p.position) && p.position >= threshold);
  if (!reached || !p.watchedBefore) return reached;
  return known && p.startedAt < threshold;
}

export function onClose<T>(finished: T | undefined, held: T | undefined, nextStarting: boolean): { ask?: T; hold?: T } {
  const title = finished ?? held;
  if (title === undefined) return {};
  return nextStarting ? { hold: title } : { ask: title };
}

export interface Held<T> { title: T; show?: number; at: number }
export function heldFor<T>(held: Held<T> | undefined, show: number | undefined, now: number): T | undefined {
  if (!held || held.show === undefined || held.show !== show || now - held.at >= HOLD_MAX_MS) return undefined;
  return held.title;
}

export function titleLine(title: string, season?: number, episode?: number, episodeName?: string): string {
  if (season === undefined || episode === undefined) return title;
  return [title, `S${season} E${episode}`, episodeName || undefined].filter(Boolean).join(" · ");
}

/** The position and length at a close: the element's own while it still has a length, else the last ones seen (the
 * stream is torn down before the close effects run, leaving no length and position 0). */
export function playedNow(el: { duration: number; currentTime: number } | null | undefined, last: { position: number; duration: number }): { position: number; duration: number } {
  if (el && Number.isFinite(el.duration) && el.duration > 0) return { position: el.currentTime, duration: el.duration };
  return last;
}

/** An IMDb id (`tt` and digits) that is safe to put into a link. */
export const validIMDbID = (id: string | undefined): id is string => id !== undefined && /^tt\d+$/.test(id);

export const shouldAskToRate = (p: { askForRating: boolean; hasEntry: boolean; asked: boolean; sameProfile: boolean }) =>
  p.askForRating && !p.hasEntry && !p.asked && p.sameProfile;
