/** The episode Next Episode plays (moved from Player.tsx): the same season's next one, else the next season's lowest.
 * Among its copies, `best` of those from the library the current one plays from (spec 2.6, decision 13: a deliberate
 * departure from native's NextUpFinder.best, which picks across every library), else `best` of all of them. */
import { sourceKeyOf, type LibraryEntry } from "../library";

export function nextEpisode(entries: LibraryEntry[], current: LibraryEntry | undefined,
  best: (copies: LibraryEntry[]) => LibraryEntry | undefined): LibraryEntry | undefined {
  const m = current?.match;
  if (!current || !m || m.kind !== "tv" || m.season === undefined || m.episode === undefined) return undefined;
  const show = entries.filter((e) => e.match?.tmdbID === m.tmdbID && e.match.kind === "tv" && e.match.season !== undefined && e.match.episode !== undefined);
  let copies = show.filter((e) => e.match!.season === m.season && e.match!.episode === m.episode! + 1);
  if (!copies.length) {
    const following = show.filter((e) => e.match!.season === m.season! + 1);
    const first = Math.min(...following.map((e) => e.match!.episode!));
    copies = following.filter((e) => e.match!.episode === first);
  }
  if (!copies.length) return undefined;
  const key = sourceKeyOf(current);
  const same = copies.filter((e) => sourceKeyOf(e) === key);
  return (same.length ? best(same) ?? same[0] : best(copies)) ?? copies[0];
}
