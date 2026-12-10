import { useQuery } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { tmdb, type CatalogItem, type MediaKind } from "../api/tmdb";
import { library, type LibraryEntry } from "../lib/library";
import { putioEntries } from "../lib/putioMarks";
import { libraryScope } from "../lib/libraryScope";
import { myListItems, subscribeMyList, toggleMyList } from "../lib/myList";
import { playingFileID } from "../lib/nowPlaying";
import { settleFinishedPacks } from "../lib/seasonPack";
import { pendingTransfers, type PendingTransfer } from "../lib/smartGet";
import { positionSync } from "../lib/positionSync";
import { loadSettings, useSettings } from "../lib/settings";
import { placesFrom } from "../lib/versionReplacer";
import { replaceOldVersions } from "../lib/versionReplaceRun";
import type { PutioClient, PutioTransfer } from "../api/putio";
import { mediaServers } from "../lib/mediaServers/store";
import type { SourceKey } from "../lib/mediaServers/types";
import { mergeOldFoldersOnce } from "./oldFolderMerge";
import { useSession } from "./session";

/** The library, re-rendering when it changes. With automatic updates on (Settings → Library), put.io (when signed
 * in) and the media servers are read again when older than the chosen interval, checked once a minute while the app
 * is open; with them off, only when never read (put.io's rule for the servers too: once a read was ever saved,
 * they aren't read again on their own), when what put.io's walk reads changed (libraryScope.ts), or on Update Now. */
export function useLibrary() {
  useSyncExternalStore(library.subscribe, library.getVersion);
  const { putio } = useSession();
  const { libraryAutoUpdate, libraryUpdateMinutes, moviesFolder, tvFolder } = useSettings();
  useEffect(() => {
    const check = () => {
      const due = (since: number) => since === 0 || (libraryAutoUpdate && Date.now() - since > libraryUpdateMinutes * 60_000);
      if (putio && (due(library.updatedAt) || library.needsRescan(libraryScope(loadSettings())))) void refreshLibrary(putio);
      // A server that didn't answer isn't asked again every minute: the last try counts too.
      if (hasMediaServers() && due(Math.max(library.sourcesReadAt(), sourcesTriedAt))) void refreshAllLibraries(undefined);
    };
    check();
    return everyMinute(check);
  }, [putio, libraryAutoUpdate, libraryUpdateMinutes, moviesFolder, tvFolder]);
  return library;
}

/** Media servers listed here, or entries of one the library still holds (removed in another tab: the read takes them
 * away). */
const hasMediaServers = () => mediaServers.hasAny() || library.heldSourceKeys().length > 0;
/** When this page last started reading every media server (0: not yet). */
let sourcesTriedAt = 0;

/** put.io's library (when signed in) and every media server, side by side. `only`: that media server alone (just
 * added, shown again, or access allowed). Never rejects. */
export function refreshAllLibraries(putio: PutioClient | undefined, options: { afterChanges?: boolean; only?: SourceKey } = {}): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  if (putio && !options.only) jobs.push(refreshLibrary(putio, options.afterChanges).catch((error: unknown) => console.warn("put.io: the library update didn't finish.", error)));
  if (hasMediaServers()) {
    if (!options.only) sourcesTriedAt = Date.now();
    const match = { search: catalogSearch, details: catalogDetails, seasonCount: catalogSeasonCount };
    jobs.push(import("../lib/mediaServers/refresh").then((m) => m.refreshFromApp(options.only, match))
      .catch((error: unknown) => console.warn("Media servers: the update didn't run.", error)));
  }
  return Promise.all(jobs).then(() => {});
}

/** One shared minute timer for every mounted useLibrary (many screens use it at once); runs the latest check. */
const minuteChecks = new Set<() => void>();
let minuteTimer: ReturnType<typeof setInterval> | undefined;
function everyMinute(check: () => void) {
  minuteChecks.add(check);
  minuteTimer ??= setInterval(() => { [...minuteChecks].at(-1)?.(); }, 60_000);
  return () => {
    minuteChecks.delete(check);
    if (!minuteChecks.size && minuteTimer) { clearInterval(minuteTimer); minuteTimer = undefined; }
  };
}

/** How the library looks files up on TMDB (also Fix Match's Match Automatically). */
export const catalogSearch = (kind: MediaKind, title: string, year?: number) => tmdb.searchKind(kind, title, year);
export const catalogSeasonCount = (tmdbID: number) => tmdb.seasonCount(tmdbID);
/** TMDB's title, year and artwork for an id a media server knows. */
const catalogDetails = (kind: MediaKind, tmdbID: number) => tmdb.item(kind, tmdbID);
/** How many episodes a show's season has (TMDB); undefined when unknown. Sizes Smart Get's limit for a season pack. */
export const catalogSeasonEpisodes = (tmdbID: number, season: number): Promise<number | undefined> =>
  tmdb.detail("tv", tmdbID).then((d) => d.seasons.find((s) => s.number === season)?.episodeCount || undefined);

/** `afterChanges`: put.io just changed, so a refresh already running (which may have read the old state) doesn't count.
 * Once put.io was read: finished files mark their titles, put.io is asked about files the person holds something of
 * that the library doesn't have (lib/library.ts `confirmGone`), and those gone 30 days are dropped. Those checks
 * don't hold up the returned promise. */
export function refreshLibrary(putio: NonNullable<ReturnType<typeof useSession>["putio"]>, afterChanges = false): Promise<void> {
  const refreshed = library.refresh(putio, catalogSearch, libraryScope(loadSettings()), { afterChanges, seasonCount: catalogSeasonCount });
  void refreshed.then(async (read) => {
    if (!read) return;
    library.recordTitleMarks();
    await library.confirmGone(putio);
    library.pruneLongGone();
  }).catch((error: unknown) => console.warn("After the library update:", error));
  return refreshed.then(() => {});
}

/** Settles finished season and episode downloads the app sent, each once (lib/seasonPack.ts): packs go into the
 * library under their show, with one library read per call, and a pack without its episode says so. `stillCurrent`:
 * the account that asked is still signed in. */
export function settlePacks(putio: NonNullable<ReturnType<typeof useSession>["putio"]>, items: { transfer: { id: number; file_id?: number; name?: string }; pending: PendingTransfer }[], toast: (message: string) => void, stillCurrent: () => boolean) {
  return settleFinishedPacks(items, {
    putio, toast, stillCurrent,
    recordPack: (folder, show) => library.recordPack(folder, show),
    refresh: () => void refreshLibrary(putio, true),
  });
}

/** Keep one version (lib/versionReplaceRun.ts): once a finished download the app sent is in the library, its old
 * copies go to put.io's Trash (each transfer once per account), their watch state carried over. `live`: put.io's
 * transfer list; `stillCurrent`: the account that asked is still signed in. */
export function replaceVersions(putio: NonNullable<ReturnType<typeof useSession>["putio"]>, account: string, live: PutioTransfer[], items: { transfer: PutioTransfer; pending: PendingTransfer }[], toast: (message: string) => void, stillCurrent: () => boolean) {
  return replaceOldVersions(items, {
    putio, account, toast, stillCurrent,
    tracked: () => pendingTransfers().map((pending) => ({ pending, transfer: live.find((t) => t.id === pending.transferID) })),
    keepOneVersion: () => loadSettings().keepOneVersion,
    entries: () => putioEntries(library.entries),
    isRefreshing: () => library.isRefreshing,
    places: () => placesFrom(library.folderTree, loadSettings()),
    playingFileID,
    carry: (from, to) => library.carryWatchState(from, to),
    forget: (ids) => library.forget(ids),
    sendPositions: () => void positionSync.sendPending(putio),
    refresh: () => void refreshLibrary(putio, true),
  });
}

/** Positions saved on other devices, read without reading all of put.io: when the app opens, when it comes back
 * to the front (`onFocus`), and when Home opens. Saves that didn't reach put.io are sent first. At most every 30 s. */
export function usePositionChecks({ onFocus = false } = {}) {
  const { putio } = useSession();
  useEffect(() => {
    if (!putio) return;
    const check = () => { if (document.visibilityState !== "hidden") void positionSync.check(putio); };
    check();
    if (!onFocus) return;
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [putio, onFocus]);
}

/** The first time the app opens signed in: merges the old AMDB/Movies and AMDB/TV folders into Movies and TV Series
 * (once per account), reads the library again and says what moved. */
export function useOldFolderMerge() {
  const { putio } = useSession();
  const toast = useToast();
  useEffect(() => {
    if (!putio) return;
    void mergeOldFoldersOnce(putio, () => refreshLibrary(putio, true)).then((result) => {
      if (result?.message) toast(result.message);
    });
  }, [putio, toast]);
}

export function useAccount() {
  const { putio } = useSession();
  return useQuery({
    queryKey: ["account"],
    queryFn: () => putio!.account(),
    enabled: Boolean(putio),
    staleTime: 30_000,
  });
}

/** A library file as a title (movie or show) to open. */
export function entryItem(entry: LibraryEntry): CatalogItem | undefined {
  const m = entry.match;
  return m ? { tmdbID: m.tmdbID, kind: m.kind, title: m.title, year: m.year, posterPath: m.posterPath, backdropPath: m.backdropPath } : undefined;
}

// MARK: My List

const MyListContext = createContext<{ items: CatalogItem[]; has: (i: CatalogItem) => boolean; toggle: (i: CatalogItem) => void } | null>(null);

/** My List (lib/myList.ts), re-rendering when it changes here or a profile's is put in place. */
export function MyListProvider({ children }: { children: ReactNode }) {
  const items = useSyncExternalStore(subscribeMyList, myListItems);
  const has = useCallback((i: CatalogItem) => items.some((x) => x.tmdbID === i.tmdbID && x.kind === i.kind), [items]);
  const toggle = useCallback((i: CatalogItem) => toggleMyList(i), []);
  const value = useMemo(() => ({ items, has, toggle }), [items, has, toggle]);
  return <MyListContext.Provider value={value}>{children}</MyListContext.Provider>;
}

export function useMyList() {
  const value = useContext(MyListContext);
  if (!value) throw new Error("useMyList outside MyListProvider");
  return value;
}

// MARK: Toasts

const ToastContext = createContext<(message: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    // Longer messages (the folder merge) stay up long enough to read.
    const timer = setTimeout(() => setMessage(null), Math.max(4000, message.length * 55));
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <ToastContext.Provider value={setMessage}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">{message && <div className="toast">{message}</div>}</div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
