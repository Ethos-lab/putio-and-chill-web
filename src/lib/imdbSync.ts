/** Keeps the profile's IMDb history and watchlist fresh: at start, every 15 minutes while this tab is visible, and
 * when it becomes visible again. The work is in a lazy chunk (watchHistory/sync.ts). */
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { configureLoadedIMDb } from "./imdbRatings";
import { useSettings } from "./settings";
import { accountEpoch } from "./signOut";

export const SYNC_EVERY_MS = 15 * 60_000;

export function syncNow(link: string | null, queryClient: QueryClient): Promise<void> {
  return import("./watchHistory/sync").then((m) => m.syncIMDb(link, true, queryClient));
}

type SyncModule = Pick<typeof import("./watchHistory/sync"), "syncIMDb">;

/** One sync run. Signing out while the chunk is still arriving must not let it run afterwards with the old link
 * (it would read IMDb and write that account's history back). */
export function startSync(link: string, queryClient: QueryClient, load: () => Promise<SyncModule> = () => import("./watchHistory/sync")): Promise<void> {
  const epoch = accountEpoch();
  return load().then((m) => { if (accountEpoch() === epoch) return m.syncIMDb(link, false, queryClient); }).catch(() => {});
}

export function useIMDbSync(): void {
  const link = useSettings().imdbWatchlist;
  const queryClient = useQueryClient();
  useEffect(() => {
    // A Kids profile has no link (part 2 blanks it): nothing from IMDb.
    if (!link) {
      // The old profile's history must not linger in memory: a store that's loaded is reconfigured to none (one that
      // isn't holds nothing, and configures itself when it is created).
      configureLoadedIMDb(null);
      return;
    }
    const run = () => { void startSync(link, queryClient); };
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") run(); }, SYNC_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [link, queryClient]);
}
