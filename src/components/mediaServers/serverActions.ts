/** What Settings → Media Servers and the Plex dialog change: removing a server (as native's SourceRegistry), a Plex
 * server shown or hidden, a Plex sign-in kept. Loaded when needed: it brings the refresh and the clients. */
import { JellyfinClient } from "../../lib/mediaServers/jellyfin/client";
import type { PlexSignInState } from "../../lib/mediaServers/plex/signIn";
import { removeMediaServer, type ServerRemoval } from "../../lib/mediaServers/refresh";
import { appRegistryDeps, type RegistryDeps } from "../../lib/mediaServers/registry";
import { reachOf } from "../../lib/mediaServers/serverAddress";
import { mediaServers, type JellyfinServer, type MediaServerStore } from "../../lib/mediaServers/store";
import { serverWrites } from "../../lib/mediaServers/storeWrites";
import type { SourceKey } from "../../lib/mediaServers/types";

export interface ActionDeps {
  store: MediaServerStore;
  /** refresh.ts's removeMediaServer: the library's entries first, then the list and the secrets. */
  remove: (removal: ServerRemoval) => Promise<void>;
  registry: () => Promise<Pick<RegistryDeps, "fetch" | "page" | "localNetworkAccess">>;
}
const appDeps = (): ActionDeps => ({ store: mediaServers, remove: (r) => removeMediaServer(r), registry: appRegistryDeps });

/** Jellyfin's Sessions/Logout for this device, best effort (never throws); skipped where this page can't reach the
 * server. */
async function jellyfinSignOut(server: JellyfinServer, token: string, deviceID: string, deps: Awaited<ReturnType<ActionDeps["registry"]>>): Promise<void> {
  let reach: ReturnType<typeof reachOf>;
  try { reach = reachOf(server.address, deps.page, deps.localNetworkAccess); } catch { return; }
  if (reach === "blocked") return;
  await new JellyfinClient({ address: server.address, deviceID, token, fetch: deps.fetch, localNetwork: reach === "localNetwork" }).signOut();
}

/** Removes a server (or the Plex account). Throws when the library's part can't load: then nothing changed. A Jellyfin
 * server's session is ended afterwards with the token it had, not waited on. */
export async function removeServer(removal: ServerRemoval, d: ActionDeps = appDeps()): Promise<void> {
  const server = removal.kind === "jellyfin" ? d.store.value.jellyfin.find((s) => s.serverID === removal.id) : undefined;
  const token = server && d.store.secret(`jellyfin.${server.serverID}`);
  const deviceID = d.store.deviceID();
  await d.remove(removal);
  if (server && token) void d.registry().then((deps) => jellyfinSignOut(server, token, deviceID, deps)).catch(() => {});
}

/** Show in Library. Off: the server's videos leave the library (its watch state comes back from Plex when it's shown).
 * On: listed again; returns its key, to read it now. */
export async function setPlexShown(serverID: string, shown: boolean, d: ActionDeps = appDeps()): Promise<SourceKey | undefined> {
  if (!shown) { await d.remove({ kind: "plexHidden", id: serverID }); return undefined; }
  serverWrites(d.store).setPlexHidden(serverID, false);
  return `px:${serverID}`;
}

/** Keeps a finished Plex sign-in: the account, its servers and their tokens (hidden flags stay for servers already
 * listed). Returns the shown servers' keys, to read them now. */
export function plexSignedIn(store: MediaServerStore, done: Extract<PlexSignInState, { step: "done" }>, now: number): SourceKey[] {
  const w = serverWrites(store);
  w.setPlexAccount(done.account, done.token);
  w.setPlexServers(done.servers.map((s) => ({ serverID: s.serverID, name: s.name, connections: s.connections, accessToken: s.accessToken })), now);
  return store.value.plexServers.filter((s) => !s.isHidden).map((s) => `px:${s.serverID}`);
}
