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

interface SyncEnv {
  setInterval: (run: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  doc: { visibilityState: string; addEventListener: (type: "visibilitychange", run: () => void) => void; removeEventListener: (type: "visibilitychange", run: () => void) => void };
}

/** Runs `run` right away, then every 15 minutes while visible and whenever the tab becomes visible; returns the cleanup. */
export function scheduleSync(run: () => void, env: SyncEnv = { setInterval: (f, ms) => window.setInterval(f, ms), clearInterval: (id) => window.clearInterval(id as number), doc: document }): () => void {
  run();
  const timer = env.setInterval(() => { if (env.doc.visibilityState === "visible") run(); }, SYNC_EVERY_MS);
  const onVisible = () => { if (env.doc.visibilityState === "visible") run(); };
  env.doc.addEventListener("visibilitychange", onVisible);
  return () => { env.clearInterval(timer); env.doc.removeEventListener("visibilitychange", onVisible); };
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
    return scheduleSync(() => { void startSync(link, queryClient); });
  }, [link, queryClient]);
}
