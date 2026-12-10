import { isPutioEntry, type LibraryEntry } from "./library";

/** "In put.io" marks look at put.io's own copies only (native isPutio): a title on a media server can still be got. */
export const putioEntries = (entries: readonly LibraryEntry[]): LibraryEntry[] => entries.filter(isPutioEntry);

/** `kind-tmdbID` of every matched title among `entries`; `putioOnly` leaves out media-server copies. */
export function titleKeys(entries: readonly LibraryEntry[], putioOnly: boolean): Set<string> {
  return new Set((putioOnly ? putioEntries(entries) : entries).flatMap((e) => (e.match ? [`${e.match.kind}-${e.match.tmdbID}`] : [])));
}

/** The episode numbers a season holds in put.io (for the season's "In put.io" mark and whether Get season shows). */
export const putioEpisodes = (files: readonly LibraryEntry[]): number[] =>
  putioEntries(files).flatMap((f) => (f.match?.episode !== undefined ? [f.match.episode] : []));
