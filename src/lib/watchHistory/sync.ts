/** One IMDb sync (native `syncIMDb`): the profile's link, the history read (when stale, or forced), then the watchlist
 * (only when stale, or forced). */
import type { QueryClient } from "@tanstack/react-query";
import { library } from "../library";
import { playedTitles, seenTitlesNotInLibrary, type SeenMark } from "./played";
import { watchHistory, type WatchHistory } from "./store";
import type { WatchedTitle } from "./watched";

export interface SyncDeps {
  history: Pick<WatchHistory, "configure" | "load">;
  played(): WatchedTitle[];
  seen(): SeenMark[];
  invalidate(force: boolean): Promise<void>;
}

export async function runSync(link: string | null, force: boolean, deps: SyncDeps): Promise<void> {
  deps.history.configure(link);
  await deps.history.load(deps.played(), deps.seen(), { force });
  if (link) await deps.invalidate(force);
}

export function syncIMDb(link: string | null, force: boolean, queryClient: QueryClient): Promise<void> {
  return runSync(link, force, {
    history: watchHistory,
    played: () => playedTitles(library),
    seen: () => seenTitlesNotInLibrary(library),
    invalidate: (all) => queryClient.invalidateQueries({ queryKey: ["imdb-list"], ...(all ? {} : { stale: true }) }),
  });
}
