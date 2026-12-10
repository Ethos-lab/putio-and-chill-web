/** How many episodes a show's library entries hold: copies of one episode (put.io and a media server, or two
 * qualities) count once. A copy is what Next Episode (player/nextEpisode.ts) treats as one: the same season and
 * episode number. A file without both counts as itself. */
import type { LibraryEntry } from "./library";

export function episodeCopyKey(entry: LibraryEntry): string {
  const m = entry.match;
  return m?.season !== undefined && m.episode !== undefined ? `${m.season}:${m.episode}` : `f${entry.id}`;
}

export const countEpisodes = (entries: LibraryEntry[]): number => new Set(entries.map(episodeCopyKey)).size;
