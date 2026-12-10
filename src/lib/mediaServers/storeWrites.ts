/** Changing the saved media servers (adding, signing in, removing, hiding, the Plex list and address in use): apart from
 * store.ts so the first page load carries only its reads. Called by lazy code only (the refresh, the registry,
 * Settings and its dialogs). */
import type { FolderRecord, JellyfinServer, MediaServers, MediaServerStore, PlexConnection, PlexServerRecord, WebDAVServer } from "./store";

export function serverWrites(store: MediaServerStore) {
  const withSecret = (name: string, value: string | undefined): Record<string, string> => {
    const next = { ...store.allSecrets() };
    if (value === undefined) delete next[name]; else next[name] = value;
    return next;
  };
  return {
    addJellyfin(server: JellyfinServer, token: string): void {
      store.save({ ...store.value, jellyfin: [...store.value.jellyfin.filter((s) => s.serverID !== server.serverID), server] },
        withSecret(`jellyfin.${server.serverID}`, token));
    },
    removeJellyfin(serverID: string): void {
      store.save({ ...store.value, jellyfin: store.value.jellyfin.filter((s) => s.serverID !== serverID) }, withSecret(`jellyfin.${serverID}`, undefined));
    },
    setPlexAccount(account: { username: string; uuid: string }, token: string): void {
      store.save({ ...store.value, plexAccount: account }, withSecret("plex.account", token));
    },
    setPlexServers(servers: { serverID: string; name: string; connections: PlexConnection[]; accessToken: string }[], now: number): void {
      if (servers.length === 0 && store.value.plexServers.length > 0) { store.save({ ...store.value, plexCheckedAt: now }); return; }
      const before = new Map(store.value.plexServers.map((s) => [s.serverID, s]));
      let secrets = { ...store.allSecrets() };
      for (const s of store.value.plexServers) delete secrets[`plex.${s.serverID}`];
      const seen = new Set<string>();
      const unique = servers.filter((s) => !seen.has(s.serverID) && seen.add(s.serverID));
      const plexServers = unique.map((s): PlexServerRecord => {
        secrets = { ...secrets, [`plex.${s.serverID}`]: s.accessToken };
        const old = before.get(s.serverID);
        const record: PlexServerRecord = { serverID: s.serverID, name: s.name, connections: s.connections, isHidden: old?.isHidden ?? false };
        if (old?.connection && s.connections.some((c) => c.uri === old.connection)) record.connection = old.connection;
        return record;
      });
      store.save({ ...store.value, plexServers, plexCheckedAt: now }, secrets);
    },
    setPlexHidden(serverID: string, hidden: boolean): void {
      store.save({ ...store.value, plexServers: store.value.plexServers.map((s) => (s.serverID === serverID ? { ...s, isHidden: hidden } : s)) });
    },
    setPlexConnection(serverID: string, uri: string | undefined): void {
      const current = store.value.plexServers.find((s) => s.serverID === serverID);
      if (!current || current.connection === uri) return;
      store.save({
        ...store.value,
        plexServers: store.value.plexServers.map((s) => {
          if (s.serverID !== serverID) return s;
          const next = { ...s };
          if (uri === undefined) delete next.connection; else next.connection = uri;
          return next;
        }),
      });
    },
    removePlex(): void {
      const secrets = Object.fromEntries(Object.entries(store.allSecrets()).filter(([k]) => !k.startsWith("plex.")));
      const rest: MediaServers = { ...store.value, plexServers: [] };
      delete rest.plexAccount;
      delete rest.plexCheckedAt;
      store.save(rest, secrets);
    },
    addWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void {
      const has = Boolean(password) && Boolean(server.username);
      store.save({ ...store.value, webdav: [...store.value.webdav.filter((s) => s.id !== server.id), { ...server, hasPassword: has }] },
        withSecret(`webdav.${server.id}`, has ? password : undefined));
    },
    /** An empty password keeps the saved one, but only for the same user. */
    updateWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void {
      const old = store.value.webdav.find((s) => s.id === server.id);
      if (!old) return;
      const keep = !password && old.hasPassword && old.username === server.username;
      const value = password && server.username ? password : keep ? store.allSecrets()[`webdav.${server.id}`] : undefined;
      store.save({ ...store.value, webdav: store.value.webdav.map((s) => (s.id === server.id ? { ...server, hasPassword: value !== undefined } : s)) },
        withSecret(`webdav.${server.id}`, value));
    },
    removeWebDAV(id: string): void {
      store.save({ ...store.value, webdav: store.value.webdav.filter((s) => s.id !== id) }, withSecret(`webdav.${id}`, undefined));
    },
    addFolder(folder: FolderRecord): void { store.save({ ...store.value, folders: [...store.value.folders.filter((f) => f.id !== folder.id), folder] }); },
    removeFolder(id: string): void { store.save({ ...store.value, folders: store.value.folders.filter((f) => f.id !== id) }); },
  };
}

export type ServerWrites = ReturnType<typeof serverWrites>;
