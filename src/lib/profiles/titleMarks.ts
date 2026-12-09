import { setOwn } from "./logs";
import type { TitleMark } from "./profileFile";

/** How long an unwatched mark is kept (as My List keeps removals): an older copy of the profile can't bring the
 * watched mark back meanwhile. Watched marks are kept: they're the history. */
export const KEEP_UNWATCHED_MS = 90 * 86_400_000;

/** `m:<tmdb id>` for a movie, `e:<tmdb id>:<season>:<episode>` for an episode; none for a show's file that isn't one
 * episode, or a person. */
export function titleKey(t: { tmdbID: number; kind: string; season?: number; episode?: number }): string | undefined {
  if (t.kind === "movie") return `m:${t.tmdbID}`;
  if (t.kind === "tv" && t.season !== undefined && t.episode !== undefined) return `e:${t.tmdbID}:${t.season}:${t.episode}`;
  return undefined;
}

/** A whole show marked seen ("Seen it" in Surprise Me), not one episode. */
export const showKey = (tmdbID: number): string => `t:${tmdbID}`;

const INT = /^[+-]?\d+$/;

/** The movie or show a key is about, and the episode. */
export function parseTitleKey(key: string): { tmdbID: number; kind: "movie" | "tv"; season?: number; episode?: number } | undefined {
  // Like native's split: empty pieces don't count.
  const parts = key.split(":").filter((p) => p !== "");
  if (!parts.every((p, i) => i === 0 || INT.test(p))) return undefined;
  const n = (i: number) => Number(parts[i]);
  switch (parts[0]) {
    case "m":
      return parts.length === 2 ? { tmdbID: n(1), kind: "movie" } : undefined;
    case "e":
      return parts.length === 4 ? { tmdbID: n(1), kind: "tv", season: n(2), episode: n(3) } : undefined;
    case "t":
      return parts.length === 2 ? { tmdbID: n(1), kind: "tv" } : undefined;
    default:
      return undefined;
  }
}

/** Whether `next` replaces `current`: it's newer; from the same millisecond, only an unwatched mark replaces a
 * watched one. Every merge then picks the same mark whichever copy comes first. */
export function markWins(next: TitleMark, current: TitleMark | undefined): boolean {
  if (current === undefined) return true;
  return next.at !== current.at ? next.at > current.at : !next.watched && current.watched;
}

/** The newest mark per title; unwatched ones older than `KEEP_UNWATCHED_MS` are dropped. */
export function mergeMarks(a: Record<string, TitleMark>, b: Record<string, TitleMark>, now: number): Record<string, TitleMark> {
  const merged: Record<string, TitleMark> = {};
  for (const source of [a, b]) {
    for (const [key, mark] of Object.entries(source)) {
      const current = Object.prototype.hasOwnProperty.call(merged, key) ? merged[key] : undefined;
      if (markWins(mark, current)) setOwn(merged, key, mark);
    }
  }
  return pruneMarks(merged, now);
}

export function pruneMarks(marks: Record<string, TitleMark>, now: number): Record<string, TitleMark> {
  const kept: Record<string, TitleMark> = {};
  for (const [key, mark] of Object.entries(marks)) {
    if (mark.watched || now - mark.at < KEEP_UNWATCHED_MS) setOwn(kept, key, mark);
  }
  return kept;
}
