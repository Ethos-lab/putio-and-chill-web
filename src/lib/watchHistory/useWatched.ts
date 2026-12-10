/** What counts as watched for Surprise Me and Blast from the Past, and the history's state for Settings: this
 * browser's played titles and marks, the profile's ratings, and its IMDb history (loaded when stale). */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { library } from "../library";
import { allRatings, subscribeRatings } from "../ratings";
import { useSettings } from "../settings";
import { surpriseSeen } from "../surprise";
import { playedTitles, seenTitlesNotInLibrary } from "./played";
import { watchHistory, type HistoryProblem } from "./store";
import type { IMDbWatchStats, WatchedTitle } from "./watched";

export interface Watched {
  watched: WatchedTitle[];
  seen: Set<string>;
  loading: boolean;
  loadedAt?: number;
  failed: boolean;
  problem?: HistoryProblem;
  stats: IMDbWatchStats;
  whenLoaded(ms: number): Promise<void>;
}

const subscribeHistory = (l: () => void) => watchHistory.subscribe(l);
const historyVersion = () => watchHistory.version;

export function useWatched(): Watched {
  const link = useSettings().imdbWatchlist;
  const libVersion = useSyncExternalStore(library.subscribe, library.getVersion);
  const version = useSyncExternalStore(subscribeHistory, historyVersion);
  const ratings = useSyncExternalStore(subscribeRatings, allRatings);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const played = useMemo(() => playedTitles(library), [libVersion]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const marks = useMemo(() => seenTitlesNotInLibrary(library), [libVersion]);

  useEffect(() => {
    watchHistory.configure(link);
    void watchHistory.load(playedTitles(library), seenTitlesNotInLibrary(library));
  }, [link]);

  return useMemo(() => {
    const watched = watchHistory.titles(played, marks);
    return {
      watched,
      seen: surpriseSeen(watched, library.titleMarks(), ratings),
      loading: watchHistory.loading,
      loadedAt: watchHistory.loadedAt,
      failed: watchHistory.lastSyncFailed,
      problem: watchHistory.problem,
      stats: watchHistory.stats,
      whenLoaded: (ms: number) => watchHistory.whenLoaded(ms),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, ratings, played, marks, libVersion]);
}
