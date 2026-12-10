/** The media servers added in this browser (native: LocalStore lists + the device-only keychain). Secrets live under
 * their own key with native's keychain account names; neither key is ever in a profile file. Kept across a put.io
 * sign-out: they are this browser's. */
import { useSyncExternalStore } from "react";
import { keys, readJSON, writeJSON } from "../storage";

export interface JellyfinServer { serverID: string; name: string; address: string; userID: string; userName: string }
export interface PlexConnection { uri: string; isLocal: boolean; isRelay: boolean }
export interface PlexServerRecord { serverID: string; name: string; connections: PlexConnection[]; connection?: string; isHidden: boolean }
export interface WebDAVServer { id: string; name: string; address: string; username?: string; hasPassword: boolean }
export interface FolderRecord { id: string; name: string }
export interface MediaServers {
  version: 1;
  jellyfin: JellyfinServer[];
  plexAccount?: { username: string; uuid: string };
  plexServers: PlexServerRecord[];
  plexCheckedAt?: number;
  webdav: WebDAVServer[];
  folders: FolderRecord[];
}
export type SecretName = `jellyfin.${string}` | "plex.account" | `plex.${string}` | `webdav.${string}`;

const EMPTY: MediaServers = { version: 1, jellyfin: [], plexServers: [], webdav: [], folders: [] };

function readList(key: string): MediaServers {
  const raw = readJSON<Partial<MediaServers> | null>(key, null);
  if (!raw || typeof raw !== "object") return { ...EMPTY };
  const list: MediaServers = {
    version: 1,
    jellyfin: Array.isArray(raw.jellyfin) ? raw.jellyfin : [],
    plexServers: Array.isArray(raw.plexServers) ? raw.plexServers : [],
    webdav: Array.isArray(raw.webdav) ? raw.webdav : [],
    folders: Array.isArray(raw.folders) ? raw.folders : [],
  };
  if (raw.plexAccount) list.plexAccount = raw.plexAccount;
  if (typeof raw.plexCheckedAt === "number") list.plexCheckedAt = raw.plexCheckedAt;
  return list;
}

function readSecrets(key: string): Record<string, string> {
  const raw = readJSON<Record<string, string> | null>(key, null);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

export class MediaServerStore {
  private list: MediaServers;
  private secrets: Record<string, string>;
  private device: string | undefined;
  private listeners = new Set<() => void>();
  /** The list was read from storage (false: never saved, or unreadable). Only a list that was read says a server is
   * gone, so its library entries and watch state can go. */
  loaded = false;
  constructor(private readonly k: { list: string; secrets: string; device: string } = { list: keys.mediaServers, secrets: keys.mediaServerSecrets, device: keys.deviceID }) {
    this.list = this.readList();
    this.secrets = readSecrets(k.secrets);
  }
  private readList(): MediaServers {
    const raw = readJSON<unknown>(this.k.list, null);
    this.loaded = typeof raw === "object" && raw !== null && !Array.isArray(raw);
    return readList(this.k.list);
  }
  get value(): MediaServers { return this.list; }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  /** Another tab changed the servers: read them again. */
  reload(): void {
    this.list = this.readList();
    this.secrets = readSecrets(this.k.secrets);
    this.emit();
  }

  private save(list: MediaServers, secrets?: Record<string, string>) {
    this.list = list;
    this.loaded = true;
    writeJSON(this.k.list, list);
    if (secrets) { this.secrets = secrets; writeJSON(this.k.secrets, secrets); }
    this.emit();
  }
  private emit() { for (const l of [...this.listeners]) l(); }
  private withSecret(name: string, value: string | undefined): Record<string, string> {
    const next = { ...this.secrets };
    if (value === undefined) delete next[name]; else next[name] = value;
    return next;
  }

  deviceID(): string {
    if (this.device) return this.device;
    let id = readJSON<string | null>(this.k.device, null);
    if (typeof id !== "string") { id = crypto.randomUUID(); writeJSON(this.k.device, id); }
    this.device = id;
    return id;
  }
  secret(name: SecretName): string | undefined { return this.secrets[name]; }
  hasAny(): boolean {
    const l = this.list;
    return l.jellyfin.length + l.plexServers.length + l.webdav.length + l.folders.length > 0 || l.plexAccount !== undefined;
  }
  /** The hub row: put.io + Jellyfin + shown Plex servers + WebDAV + folders. */
  libraryCount(putio: boolean): number {
    const l = this.list;
    return (putio ? 1 : 0) + l.jellyfin.length + l.plexServers.filter((s) => !s.isHidden).length + l.webdav.length + l.folders.length;
  }

  addJellyfin(server: JellyfinServer, token: string): void {
    this.save({ ...this.list, jellyfin: [...this.list.jellyfin.filter((s) => s.serverID !== server.serverID), server] },
      this.withSecret(`jellyfin.${server.serverID}`, token));
  }
  removeJellyfin(serverID: string): void {
    this.save({ ...this.list, jellyfin: this.list.jellyfin.filter((s) => s.serverID !== serverID) }, this.withSecret(`jellyfin.${serverID}`, undefined));
  }
  setPlexAccount(account: { username: string; uuid: string }, token: string): void {
    this.save({ ...this.list, plexAccount: account }, this.withSecret("plex.account", token));
  }
  setPlexServers(servers: { serverID: string; name: string; connections: PlexConnection[]; accessToken: string }[], now: number): void {
    if (servers.length === 0 && this.list.plexServers.length > 0) { this.save({ ...this.list, plexCheckedAt: now }); return; }
    const before = new Map(this.list.plexServers.map((s) => [s.serverID, s]));
    let secrets = { ...this.secrets };
    for (const s of this.list.plexServers) delete secrets[`plex.${s.serverID}`];
    const seen = new Set<string>();
    const unique = servers.filter((s) => !seen.has(s.serverID) && seen.add(s.serverID));
    const plexServers = unique.map((s): PlexServerRecord => {
      secrets = { ...secrets, [`plex.${s.serverID}`]: s.accessToken };
      const old = before.get(s.serverID);
      const record: PlexServerRecord = { serverID: s.serverID, name: s.name, connections: s.connections, isHidden: old?.isHidden ?? false };
      if (old?.connection && s.connections.some((c) => c.uri === old.connection)) record.connection = old.connection;
      return record;
    });
    this.save({ ...this.list, plexServers, plexCheckedAt: now }, secrets);
  }
  setPlexHidden(serverID: string, hidden: boolean): void {
    this.save({ ...this.list, plexServers: this.list.plexServers.map((s) => (s.serverID === serverID ? { ...s, isHidden: hidden } : s)) });
  }
  setPlexConnection(serverID: string, uri: string | undefined): void {
    const current = this.list.plexServers.find((s) => s.serverID === serverID);
    if (!current || current.connection === uri) return;
    this.save({
      ...this.list,
      plexServers: this.list.plexServers.map((s) => {
        if (s.serverID !== serverID) return s;
        const next = { ...s };
        if (uri === undefined) delete next.connection; else next.connection = uri;
        return next;
      }),
    });
  }
  removePlex(): void {
    const secrets = Object.fromEntries(Object.entries(this.secrets).filter(([k]) => !k.startsWith("plex.")));
    const rest = { ...this.list, plexServers: [] };
    delete rest.plexAccount;
    delete rest.plexCheckedAt;
    this.save(rest, secrets);
  }
  addWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void {
    const has = Boolean(password) && Boolean(server.username);
    this.save({ ...this.list, webdav: [...this.list.webdav.filter((s) => s.id !== server.id), { ...server, hasPassword: has }] },
      this.withSecret(`webdav.${server.id}`, has ? password : undefined));
  }
  /** An empty password keeps the saved one, but only for the same user. */
  updateWebDAV(server: Omit<WebDAVServer, "hasPassword">, password: string | undefined): void {
    const old = this.list.webdav.find((s) => s.id === server.id);
    if (!old) return;
    const keep = !password && old.hasPassword && old.username === server.username;
    const value = password && server.username ? password : keep ? this.secrets[`webdav.${server.id}`] : undefined;
    this.save({ ...this.list, webdav: this.list.webdav.map((s) => (s.id === server.id ? { ...server, hasPassword: value !== undefined } : s)) },
      this.withSecret(`webdav.${server.id}`, value));
  }
  removeWebDAV(id: string): void {
    this.save({ ...this.list, webdav: this.list.webdav.filter((s) => s.id !== id) }, this.withSecret(`webdav.${id}`, undefined));
  }
  addFolder(folder: FolderRecord): void { this.save({ ...this.list, folders: [...this.list.folders.filter((f) => f.id !== folder.id), folder] }); }
  removeFolder(id: string): void { this.save({ ...this.list, folders: this.list.folders.filter((f) => f.id !== id) }); }
}

export const mediaServers = new MediaServerStore();
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === keys.mediaServers || e.key === keys.mediaServerSecrets) mediaServers.reload();
  });
}
export function useMediaServers(): MediaServers {
  return useSyncExternalStore((l) => mediaServers.subscribe(l), () => mediaServers.value);
}
