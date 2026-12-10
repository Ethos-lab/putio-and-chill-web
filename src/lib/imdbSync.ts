/** Keeps the profile's IMDb history and watchlist fresh: at start, every 15 minutes while this tab is visible, and
 * when it becomes visible again. The work is in a lazy chunk (watchHistory/sync.ts). */
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSettings } from "./settings";

export const SYNC_EVERY_MS = 15 * 60_000;

export function syncNow(link: string | null, queryClient: QueryClient): Promise<void> {
  return import("./watchHistory/sync").then((m) => m.syncIMDb(link, true, queryClient));
}

export function useIMDbSync(): void {
  const link = useSettings().imdbWatchlist;
  const queryClient = useQueryClient();
  useEffect(() => {
    // A Kids profile has no link (part 2 blanks it): nothing from IMDb.
    if (!link) {
      // The old profile's history must not linger in memory: the store (if it was ever loaded) is reconfigured to none.
      void import("./watchHistory/store").then((m) => m.watchHistory.configure(null)).catch(() => {});
      return;
    }
    const run = () => { void import("./watchHistory/sync").then((m) => m.syncIMDb(link, false, queryClient)).catch(() => {}); };
    run();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") run(); }, SYNC_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [link, queryClient]);
}
