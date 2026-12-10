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

/** The elements that are objects with a string id (`serverID` or `id`); `damaged` says some were dropped. */
function validElements<T>(value: unknown, idKey: string): { items: T[]; damaged: boolean } {
  if (!Array.isArray(value)) return { items: [], damaged: false };
  const items = value.filter((e): e is T => typeof e === "object" && e !== null && typeof (e as Record<string, unknown>)[idKey] === "string");
  return { items, damaged: items.length !== value.length };
}

function readList(key: string): { list: MediaServers; damaged: boolean } {
  const raw = readJSON<Partial<MediaServers> | null>(key, null);
  if (!raw || typeof raw !== "object") return { list: { ...EMPTY }, damaged: false };
  const jellyfin = validElements<JellyfinServer>(raw.jellyfin, "serverID");
  const plex = validElements<PlexServerRecord>(raw.plexServers, "serverID");
  const webdav = validElements<WebDAVServer>(raw.webdav, "id");
  const folders = validElements<FolderRecord>(raw.folders, "id");
  const list: MediaServers = { version: 1, jellyfin: jellyfin.items, plexServers: plex.items, webdav: webdav.items, folders: folders.items };
  if (raw.plexAccount) list.plexAccount = raw.plexAccount;
  if (typeof raw.plexCheckedAt === "number") list.plexCheckedAt = raw.plexCheckedAt;
  return { list, damaged: jellyfin.damaged || plex.damaged || webdav.damaged || folders.damaged };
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
    const raw = readJSON<Record<string, unknown> | null>(this.k.list, null);
    // The shape this store writes: a damaged list never counts as one with no servers.
    const shaped = typeof raw === "object" && raw !== null && ["jellyfin", "plexServers", "webdav", "folders"].every((k) => Array.isArray(raw[k]));
    const { list, damaged } = readList(this.k.list);
    // An element that couldn't be read may be a server that is still there: the list can't say one is gone.
    this.loaded = shaped && !damaged;
    return list;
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

  /** Writes the list (and the secrets, when given) and tells the listeners. For storeWrites.ts, which holds the
   * changes (lazy: only Settings, the dialogs and the refresh change servers). */
  save(list: MediaServers, secrets?: Record<string, string>): void {
    this.list = list;
    this.loaded = true;
    writeJSON(this.k.list, list);
    if (secrets) { this.secrets = secrets; writeJSON(this.k.secrets, secrets); }
    this.emit();
  }
  private emit() { for (const l of [...this.listeners]) l(); }
  /** Every secret, for storeWrites.ts (in memory; never logged). */
  allSecrets(): Readonly<Record<string, string>> { return this.secrets; }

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
