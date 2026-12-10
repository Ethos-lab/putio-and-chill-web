/** The media servers as sources to read and play from (a port of native's SourceRegistry, building sources): one
 * instance per server for the page's life, so markers and play sessions are shared, built again only when the
 * server's record or its secret changes. A lazy chunk with every client. */
import { sourceKeyOf, type LibraryEntry } from "../library";
import { indexedDBHandles, type HandleStore } from "./folders/access";
import { FolderSource } from "./folders/source";
import { JellyfinSource } from "./jellyfin/source";
import { PlexSource } from "./plex/source";
import { detectLocalNetworkAccess, reachOf } from "./serverAddress";
import { mediaServers, type MediaServerStore } from "./store";
import { serverWrites } from "./storeWrites";
import type { MediaSource, SourceKey } from "./types";
import { WebDAVSource } from "./webdav/source";

export interface RegistryDeps { fetch: typeof fetch; page: { protocol: string }; localNetworkAccess: boolean; handles: HandleStore; now?: () => number }

/** What an instance was built from: the record's JSON and its secret, compared in memory only (never logged). */
const built = new Map<SourceKey, { source: MediaSource; record: string; secret?: string; handle?: FileSystemDirectoryHandle }>();

function cached(key: SourceKey, record: unknown, secret: string | undefined, make: () => MediaSource): MediaSource {
  const json = JSON.stringify(record);
  const hit = built.get(key);
  if (hit && hit.record === json && hit.secret === secret) return hit.source;
  const source = make();
  built.set(key, { source, record: json, secret });
  return source;
}

/** "localNetwork" or "direct" for an address this page can reach; undefined when it can't (http:// from an https://
 * page without Local Network Access) or the saved address doesn't parse. */
function reach(address: string, deps: RegistryDeps): "direct" | "localNetwork" | undefined {
  try {
    const r = reachOf(address, deps.page, deps.localNetworkAccess);
    return r === "blocked" ? undefined : r;
  } catch {
    return undefined;
  }
}

/** The source for one key, or undefined when it can't be built now: its server is gone or hidden, its sign-in or
 * folder handle is missing, or this page can't reach it. */
async function sourceFor(key: SourceKey, store: MediaServerStore, deps: RegistryDeps): Promise<MediaSource | undefined> {
  const list = store.value;
  const colon = key.indexOf(":");
  const kind = key.slice(0, colon), id = key.slice(colon + 1);
  switch (kind) {
    case "jf": {
      const server = list.jellyfin.find((s) => s.serverID === id);
      const token = server && store.secret(`jellyfin.${id}`);
      const r = server && reach(server.address, deps);
      if (!server || !token || !r) return undefined;
      return cached(key, server, token, () => new JellyfinSource({ server, token, deviceID: store.deviceID(), fetch: deps.fetch, localNetwork: r === "localNetwork" }));
    }
    case "px": {
      const record = list.plexServers.find((s) => s.serverID === id);
      // Native: no Plex server is read while the account needs signing in again.
      const token = record && !record.isHidden && list.plexAccount && store.secret("plex.account") ? store.secret(`plex.${id}`) : undefined;
      if (!record || !token) return undefined;
      // As native: the address in use isn't compared (the source finds and keeps that itself).
      return cached(key, { name: record.name, connections: record.connections }, token, () => new PlexSource({
        record, token, deviceID: store.deviceID(), fetch: deps.fetch, page: deps.page, localNetworkAccess: deps.localNetworkAccess,
        onConnection: (uri) => serverWrites(store).setPlexConnection(id, uri),
        ...(deps.now ? { now: deps.now } : {}),
      }));
    }
    case "dav": {
      const server = list.webdav.find((s) => s.id === id);
      if (!server) return undefined;
      const saved = store.secret(`webdav.${id}`);
      // A user with a saved password needs it ("Sign in again" without it); one without a password signs in with "".
      if (server.username && server.hasPassword && saved === undefined) return undefined;
      const password = server.username ? saved ?? "" : undefined;
      const r = reach(server.address, deps);
      if (!r) return undefined;
      return cached(key, server, password, () => new WebDAVSource({ server, ...(password !== undefined ? { password } : {}), fetch: deps.fetch, localNetwork: r === "localNetwork" }));
    }
    case "dir": {
      const record = list.folders.find((f) => f.id === id);
      const handle = record && await deps.handles.get(id).catch(() => undefined);
      if (!record || !handle) return undefined;
      // Native compares the bookmark: a folder picked again under this id is another source.
      const hit = built.get(key);
      const same = hit?.handle && (hit.handle === handle || await hit.handle.isSameEntry(handle).catch(() => false));
      if (hit && same && hit.record === JSON.stringify(record)) return hit.source;
      const source = new FolderSource({ record, handle });
      built.set(key, { source, record: JSON.stringify(record), handle });
      return source;
    }
  }
  return undefined;
}

/** The sources to read now: signed-in Jellyfin servers, shown Plex servers, WebDAV servers, folders with a handle (in
 * that order, each in the order added, as native). */
export async function buildSources(store: MediaServerStore, deps: RegistryDeps): Promise<MediaSource[]> {
  const l = store.value;
  const keys = [
    ...l.jellyfin.map((s) => `jf:${s.serverID}`),
    ...l.plexServers.map((s) => `px:${s.serverID}`),
    ...l.webdav.map((s) => `dav:${s.id}`),
    ...l.folders.map((f) => `dir:${f.id}`),
  ];
  const sources = await Promise.all(keys.map((key) => sourceFor(key, store, deps)));
  return sources.filter((s): s is MediaSource => s !== undefined);
}

/** The one instance for an entry's source (kept per key, so markers and play sessions are shared). */
export function sourceForEntry(entry: LibraryEntry, store: MediaServerStore, deps: RegistryDeps): Promise<MediaSource | undefined> {
  const key = sourceKeyOf(entry);
  return key === "putio" ? Promise.resolve(undefined) : sourceFor(key, store, deps);
}

/** Drops a server's instance (removed): the next one is built afresh. */
export function forgetSource(key: SourceKey): void {
  built.delete(key);
}

let app: Promise<RegistryDeps> | undefined;
/** The app's deps: the browser's fetch, this page, Local Network Access, the folder handles in IndexedDB. */
export function appRegistryDeps(): Promise<RegistryDeps> {
  app ??= detectLocalNetworkAccess().then((localNetworkAccess) => ({
    fetch: window.fetch.bind(window), page: window.location, localNetworkAccess, handles: indexedDBHandles,
  }));
  return app;
}

/** `sourceForEntry` with the app's store and deps (the player). */
export async function sourceForEntryFromApp(entry: LibraryEntry): Promise<MediaSource | undefined> {
  return sourceForEntry(entry, mediaServers, await appRegistryDeps());
}
