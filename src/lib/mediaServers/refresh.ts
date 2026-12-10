/** Reading the media servers into the library (a port of native's per-source library refresh and SourceRegistry's
 * daily plex.tv look): every source at once, each with its own abort; one that fails keeps its last entries, and why
 * it failed is kept here (in memory) for Settings. A lazy chunk with every client. */
import { library as appLibrary, type LibraryIndex, type SourceMatchDeps } from "../library";
import type { LibrarySources } from "./librarySources";
import { indexedDBHandles, type HandleStore } from "./folders/access";
import { FolderPermissionError } from "./folders/source";
import { HttpError } from "./http";
import { PlexTV } from "./plex/plexTV";
import { appRegistryDeps, buildSources, forgetSource, type RegistryDeps } from "./registry";
import { mediaServers, type MediaServerStore } from "./store";
import { serverWrites } from "./storeWrites";
import type { MediaSource, SourceKey } from "./types";

export type SourceReadStatus =
  | { state: "reading" }
  | { state: "read"; at: number }
  | { state: "failed"; reason: "unreachable" | "signIn" | "permission"; at: number };

const statuses = new Map<SourceKey, SourceReadStatus>();
const statusListeners = new Set<() => void>();
function setStatus(key: SourceKey, status: SourceReadStatus | undefined) {
  if (status) statuses.set(key, status); else statuses.delete(key);
  for (const l of [...statusListeners]) l();
}
/** Each media server's last read this page load: reading, read, or why it failed. */
export const sourceReadStatus = {
  get: (key: SourceKey): SourceReadStatus | undefined => statuses.get(key),
  subscribe(listener: () => void): () => void {
    statusListeners.add(listener);
    return () => { statusListeners.delete(listener); };
  },
};

/** Why a read failed, as native's Sources rows say it: no folder access, a sign-in the server refused, or anything
 * else (off, another network, slow, an answer that wasn't readable). */
function reasonOf(error: unknown): "unreachable" | "signIn" | "permission" {
  if (error instanceof FolderPermissionError) return "permission";
  if (error instanceof HttpError && (error.status === 401 || error.status === 403)) return "signIn";
  return "unreachable";
}

/** What a refresh needs of the library (lib/library.ts). */
export type RefreshLibrary = Pick<LibraryIndex, "touch" | "heldSourceKeys"> & {
  sourcesRefreshing: boolean;
  sources(): Promise<Pick<LibrarySources, "applySource" | "removeSource">>;
};

/** The servers the store lists to read: a hidden Plex server isn't one (its entries go, as native's setHidden). A
 * server whose sign-in or folder access is missing still is: its entries and watch state stay until it's back. */
function listedKeys(store: MediaServerStore): Set<SourceKey> {
  const l = store.value;
  return new Set([
    ...l.jellyfin.map((s) => `jf:${s.serverID}`),
    ...l.plexServers.filter((s) => !s.isHidden).map((s) => `px:${s.serverID}`),
    ...l.webdav.map((s) => `dav:${s.id}`),
    ...l.folders.map((f) => `dir:${f.id}`),
  ]);
}

/** Reads being made, by source: stopped when their server is removed. */
const reading = new Map<SourceKey, AbortController>();

type RefreshParams = {
  library: RefreshLibrary; store: MediaServerStore; deps: RegistryDeps; match: SourceMatchDeps; only?: SourceKey; now?: () => number;
  build?: () => Promise<MediaSource[]>;
};

let running: { all: boolean; done: Promise<void> } | undefined;

/** Reads every media server (or `only` that one) into the library. One run at a time: a call while one runs joins it,
 * or (`only`, or a full read while an `only` one runs) waits for it, then runs. */
export function refreshMediaServers(p: RefreshParams): Promise<void> {
  const all = p.only === undefined;
  if (running) {
    if (all && running.all) return running.done;
    const next = () => refreshMediaServers(p);
    return running.done.then(next, next);
  }
  const done = readAll(p).finally(() => { if (running?.done === done) running = undefined; });
  running = { all, done };
  return done;
}

async function readAll(p: RefreshParams): Promise<void> {
  const now = p.now ?? Date.now;
  const lib = p.library;
  lib.sourcesRefreshing = true;
  lib.touch();
  try {
    // The library's writes first, before any server is asked: a sign-out or removal from now on drops a read. When
    // they can't load (a stale deploy, offline), nothing is read and nothing changes.
    let writes: Awaited<ReturnType<RefreshLibrary["sources"]>>;
    try {
      writes = await lib.sources();
    } catch (error) {
      console.warn("Media servers: the library couldn't load its part for them.", error);
      return;
    }
    const sources = await (p.build ?? (() => buildSources(p.store, p.deps)))();
    // A server removed in another tab (or a Plex server hidden there, or gone from plex.tv's list) goes from the
    // library. Only on a full read, and only against a list that was read from storage.
    if (p.only === undefined && p.store.loaded) {
      const listed = listedKeys(p.store);
      for (const key of lib.heldSourceKeys()) {
        if (key === "putio" || listed.has(key)) continue;
        writes.removeSource(key);
        forgetSource(key);
        setStatus(key, undefined);
      }
    }
    const chosen = p.only === undefined ? sources : sources.filter((s) => s.key === p.only);
    await Promise.allSettled(chosen.map(async (source) => {
      const key = source.key;
      const abort = new AbortController();
      reading.get(key)?.abort();
      reading.set(key, abort);
      setStatus(key, { state: "reading" });
      const readAt = now();
      try {
        const read = await source.libraryRead(abort.signal);
        await writes.applySource(key, read, p.match, readAt);
        if (!abort.signal.aborted) setStatus(key, { state: "read", at: now() });
      } catch (error) {
        if (!abort.signal.aborted) setStatus(key, { state: "failed", reason: reasonOf(error), at: now() });
      } finally {
        if (reading.get(key) === abort) reading.delete(key);
      }
    }));
  } finally {
    lib.sourcesRefreshing = false;
    lib.touch();
  }
}

const PLEX_SERVERS_EVERY_MS = 24 * 60 * 60 * 1000;
let plexChecking = false;

/** Plex's server list again from plex.tv when 24 h old (native's refreshPlexServersIfDue): a new or moved server and a
 * rotated server token come in without signing in again; hidden flags and the address in use stay for servers still
 * listed. An empty answer while servers are known is ignored (a plex.tv hiccup; only a sign-in empties the list). On
 * failure nothing changes, and the next read tries again. A server no longer listed leaves the library on the read
 * that follows. */
export async function refreshPlexServers(store: MediaServerStore, tv: PlexTV, now: number): Promise<void> {
  const token = store.secret("plex.account");
  if (plexChecking || !store.value.plexAccount || !token) return;
  const last = store.value.plexCheckedAt;
  if (last !== undefined && now - last < PLEX_SERVERS_EVERY_MS) return;
  plexChecking = true;
  try {
    const servers = await tv.servers(token);
    // Signed out (or in as someone else) meanwhile: this list isn't theirs.
    if (!store.value.plexAccount || store.secret("plex.account") !== token) return;
    serverWrites(store).setPlexServers(servers.map((s) => ({ serverID: s.serverID, name: s.name, connections: s.connections, accessToken: s.accessToken })), now);
  } catch {
    // The next read asks again.
  } finally {
    plexChecking = false;
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** TMDB's details for an id a server knows, tried 3 times, 1.5 s then 3 s apart (native's knownOutcome): a rate limit
 * or a blip doesn't leave the item unmatched until the next read. */
export function retryDetails(details: SourceMatchDeps["details"], sleep: (ms: number) => Promise<void> = wait): SourceMatchDeps["details"] {
  return async (kind, tmdbID) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await details(kind, tmdbID);
      } catch (error) {
        if (attempt >= 2) throw error;
        await sleep(1500 * (attempt + 1));
      }
    }
  };
}

/** The app's refresh (state/hooks.tsx `refreshAllLibraries`): its store, library and deps, the plex.tv look when it's
 * due, then the read. `match` is TMDB's lookups as the library uses them. */
export async function refreshFromApp(only: SourceKey | undefined, match: SourceMatchDeps): Promise<void> {
  const deps = await appRegistryDeps();
  await refreshPlexServers(mediaServers, new PlexTV({ deviceID: mediaServers.deviceID(), fetch: deps.fetch }), Date.now());
  await refreshMediaServers({ library: appLibrary, store: mediaServers, deps, match: { ...match, details: retryDetails(match.details) }, ...(only !== undefined ? { only } : {}) });
}

export type ServerRemoval =
  | { kind: "jellyfin" | "webdav" | "folder"; id: string }
  /** Signing out of Plex: the account and every one of its servers. */
  | { kind: "plexAccount" }
  /** A Plex server hidden: kept in the list, not read or shown. */
  | { kind: "plexHidden"; id: string };

/** Removes a media server (or hides a Plex server), as native's SourceRegistry: its library entries and watch state go
 * first, then its place in the list and its secrets. When the library's part can't load, this throws and nothing has
 * changed (the server stays listed with its entries); the caller says so. */
export async function removeMediaServer(
  removal: ServerRemoval,
  p: { library: RefreshLibrary; store: MediaServerStore; handles?: HandleStore } = { library: appLibrary, store: mediaServers, handles: indexedDBHandles },
): Promise<void> {
  const writes = await p.library.sources();
  const { store } = p;
  const w = serverWrites(store);
  const keys: SourceKey[] = removal.kind === "plexAccount" ? store.value.plexServers.map((s) => `px:${s.serverID}`)
    : removal.kind === "plexHidden" ? [`px:${removal.id}`]
    : [`${{ jellyfin: "jf", webdav: "dav", folder: "dir" }[removal.kind]}:${removal.id}`];
  for (const key of keys) {
    reading.get(key)?.abort();
    writes.removeSource(key);
    forgetSource(key);
    setStatus(key, undefined);
  }
  switch (removal.kind) {
    case "jellyfin": w.removeJellyfin(removal.id); break;
    case "webdav": w.removeWebDAV(removal.id); break;
    case "folder":
      w.removeFolder(removal.id);
      await p.handles?.delete(removal.id).catch(() => {});
      break;
    case "plexAccount": w.removePlex(); break;
    case "plexHidden": w.setPlexHidden(removal.id, true); break;
  }
}
