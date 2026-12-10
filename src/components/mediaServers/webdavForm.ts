/** Adding or editing a WebDAV server, a port of native's WebDAVSetup: the server is checked with a listing of its top
 * folder before anything is saved (the browser's own reach rules first). Loaded by the dialog when it opens: it brings
 * the WebDAV client. Never logs, and no password goes into a message. */
import { HttpError, ParseError, ReachError, TimeoutError } from "../../lib/mediaServers/http";
import { AddressError, normalizeAddress, REACH_BLOCKED, reachOf } from "../../lib/mediaServers/serverAddress";
import type { MediaServerStore, WebDAVServer } from "../../lib/mediaServers/store";
import { serverWrites } from "../../lib/mediaServers/storeWrites";
import type { SourceKey } from "../../lib/mediaServers/types";
import { WebDAVClient } from "../../lib/mediaServers/webdav/client";
import { WEBDAV_LIMITS, WEBDAV_TEXT } from "../../lib/mediaServers/webdav/source";
import { MEDIA_SERVERS_TEXT } from "./text";

/** Native's WebDAVSetup and WebDAVAddressError messages; a server the browser can't read says the CORS line. */
export const WEBDAV_FORM_TEXT = {
  insecure: "Use https:// for servers outside your home network.",
  needsSignIn: "This server needs a username and password.",
  notFound: "Nothing is at that address. Check the path.",
  notWebDAV: "That address answered, but it isn't a WebDAV server.",
  unreachable: MEDIA_SERVERS_TEXT.webdavUnreachable,
  enterPassword: "Enter the password to sign in again.",
};

export interface WebDAVFormInput { address: string; name: string; username: string; password: string }
export interface WebDAVFormDeps {
  store: MediaServerStore;
  fetch: typeof fetch;
  page: { protocol: string };
  localNetworkAccess: () => Promise<boolean>;
  newID?: () => string;
  /** Cancel: the check stops and nothing is saved. */
  signal?: AbortSignal;
}
/** Saved (its key, to read it now), or what's wrong; undefined when cancelled. */
export type WebDAVSaveResult = { key: SourceKey } | { error: string } | undefined;

/** The host without its port: the name a server gets when none is typed (native's `address.host()`). */
const hostnameOf = (address: string) => new URL(address).hostname;

function message(error: unknown, signedIn: boolean): string {
  if (error instanceof HttpError) {
    if (error.status === 401 || error.status === 403) return signedIn ? WEBDAV_TEXT.wrongPassword : WEBDAV_FORM_TEXT.needsSignIn;
    if (error.status === 404) return WEBDAV_FORM_TEXT.notFound;
    return WEBDAV_FORM_TEXT.unreachable;
  }
  if (error instanceof ParseError) return WEBDAV_FORM_TEXT.notWebDAV;
  // A refused CORS preflight looks just like a server that's off.
  if (error instanceof ReachError || error instanceof TimeoutError) return WEBDAV_TEXT.cors;
  return WEBDAV_FORM_TEXT.unreachable;
}

/** Lists `/` (within 15 s) as the server will be read: undefined when it answered, else the message (or "cancelled"). */
async function check(address: string, username: string | undefined, password: string, deps: WebDAVFormDeps): Promise<string | "cancelled" | undefined> {
  const reach = reachOf(address, deps.page, await deps.localNetworkAccess());
  if (reach === "blocked") return REACH_BLOCKED;
  if (deps.signal?.aborted) return "cancelled";
  try {
    const client = new WebDAVClient({ address, ...(username ? { username, password } : {}), fetch: deps.fetch, localNetwork: reach === "localNetwork" });
    await client.list("/", WEBDAV_LIMITS.topTimeoutMs, deps.signal);
    return deps.signal?.aborted ? "cancelled" : undefined;
  } catch (error) {
    if (deps.signal?.aborted) return "cancelled";
    return message(error, username !== undefined);
  }
}

/** Adds a server (`edit` undefined) or changes a listed one's name, username or password (its address stays), as
 * native: an empty password with a username means the server needs none; editing checks the server again only when
 * the sign-in changes; an empty password for the same user keeps the saved one; clearing the username forgets it. */
export async function saveWebDAV(input: WebDAVFormInput, edit: WebDAVServer | undefined, deps: WebDAVFormDeps): Promise<WebDAVSaveResult> {
  const writes = serverWrites(deps.store);
  const user = input.username.trim() || undefined;
  const typedName = input.name.trim();
  const result = (r: string | "cancelled" | undefined) => (r === "cancelled" ? undefined : r === undefined ? r : { error: r });

  if (edit) {
    const name = typedName || hostnameOf(edit.address);
    const server = { id: edit.id, name, address: edit.address, ...(user ? { username: user } : {}) };
    const changedUser = user !== edit.username;
    const passwordGone = edit.hasPassword && deps.store.secret(`webdav.${edit.id}`) === undefined;
    if (user && !changedUser && passwordGone && !input.password) return { error: WEBDAV_FORM_TEXT.enterPassword };
    if (user && (input.password || changedUser)) {
      const problem = await check(edit.address, user, input.password, deps);
      if (problem !== undefined) return result(problem);
      writes.updateWebDAV(server, input.password || undefined);
    } else {
      writes.updateWebDAV(server, undefined);
    }
    return { key: `dav:${edit.id}` };
  }

  let address: string;
  try {
    address = normalizeAddress(input.address);
  } catch (error) {
    return { error: error instanceof AddressError && error.problem === "insecureRemote" ? WEBDAV_FORM_TEXT.insecure : WEBDAV_TEXT.badAddress };
  }
  const problem = await check(address, user, input.password, deps);
  if (problem !== undefined) return result(problem);
  const id = (deps.newID ?? (() => crypto.randomUUID()))();
  writes.addWebDAV({ id, name: typedName || hostnameOf(address), address, ...(user ? { username: user } : {}) }, user ? input.password : undefined);
  return { key: `dav:${id}` };
}
