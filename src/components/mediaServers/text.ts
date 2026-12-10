/** Settings → Media Servers and its dialogs, in words (spec 2.11 and 2.14, verbatim; native's MediaServersView,
 * PlexServerText and WebDAVFormText). Pure: the page and the dialogs read it, and the hub row counts with it. */
import { FOLDER_TEXT } from "../../lib/mediaServers/folders/text";
import type { SourceReadStatus } from "../../lib/mediaServers/refresh";
import type { PlexServerRecord } from "../../lib/mediaServers/store";

/** A build without a TMDB token (VITE_TMDB_TOKEN): the put.io sign-in and the welcome flow say so. */
export const MISSING_TMDB_TEXT = "Missing TMDB key: add VITE_TMDB_TOKEN to .env.local and restart.";

export const librariesValue = (n: number): string => (n === 1 ? "1 library" : `${n} libraries`);
/** Native's SourceCounts.label. */
export const videosValue = (n: number): string => (n === 1 ? "1 video" : `${n} videos`);

export type PlexConnectionKind = "local" | "remote" | "relay";
export const plexConnectionName = (kind: PlexConnectionKind | undefined): string =>
  kind === "local" ? "Local" : kind === "remote" ? "Remote" : kind === "relay" ? "Relay" : "Not connected yet";
/** How the server is reached now (native's connectionKind): the address in use, a relay before a local one; undefined
 * while nothing has answered (or the address in use left the list). */
export function plexConnectionKind(record: PlexServerRecord): PlexConnectionKind | undefined {
  const c = record.connection === undefined ? undefined : record.connections.find((x) => x.uri === record.connection);
  return c ? (c.isRelay ? "relay" : c.isLocal ? "local" : "remote") : undefined;
}

/** The Help link in the browser footer: the WebDAV and CORS notes in the repo's docs. */
export const WEBDAV_HELP_URL = "https://github.com/AmirhosseinKhanlari/putio-and-chill-web/blob/main/docs/FEATURES.md#webdav-and-cors";

export const MEDIA_SERVERS_TEXT = {
  title: "Media Servers",
  signedInAs: (name: string) => `Signed in as ${name}`,
  /** The put.io row while its account loads (native). */
  signedIn: "Signed in",
  notSignedIn: "Not signed in",
  signIn: "Sign In",
  signOut: "Sign Out",
  signInPutio: "Sign in to put.io",
  cantReach: "Can't reach this server",
  signInAgain: "Not signed in. Sign in again.",
  tapToSignIn: "Not signed in. Tap to sign in.",
  /** A WebDAV row whose last read was refused (native's MediaServersView). */
  webdavWrongPassword: "Wrong username or password. Tap to change it.",
  showInLibrary: "Show in Library",
  removeAccount: "Remove Account",
  allowAccess: FOLDER_TEXT.allow,
  remove: "Remove",
  edit: "Edit",
  cancel: "Cancel",
  back: "Back",
  /** Native's AddPlexView after a failed sign-in. */
  tryAgain: "Try Again",
  addJellyfin: "Add Jellyfin Server",
  addPlex: "Add Plex Account",
  addWebDAV: "Add WebDAV Server",
  /** Native's title for the form opened on a listed server. */
  editWebDAV: "Edit WebDAV Server",
  addFolder: "Add Folder",
  plex: "Plex",
  webdav: "WebDAV",
  folders: "Folders",

  footer: "Titles in more than one library play from the one you watched last.",
  plexFooter: "Hidden servers leave your library; their watch progress comes back from Plex when you show them again.",
  foldersUnsupported: FOLDER_TEXT.unsupported,
  browserFooter: "Putio & Chill talks to your servers from this browser; nothing goes through our servers. Addresses need https://, except home-network addresses in Chrome and Edge, which ask first. WebDAV servers must allow this site (see Help).",

  removeTitle: (name: string) => `Remove ${name}?`,
  removeBody: "Its videos leave your library. You can add it again later.",
  removeFolderBody: "Its videos leave your library. Files stay where they are.",
  removePlexTitle: "Remove your Plex account?",
  removePlexBody: "Its servers' videos leave your library. You can add it again later.",
  /** A removal (or a Plex server hidden) that couldn't be made: nothing changed (refresh.ts removeMediaServer). */
  changeFailed: "Couldn't change your media servers. Try again.",

  serverAddress: "Server address",
  continue: "Continue",
  useQuickConnect: "Use Quick Connect",
  signInWithPassword: "Sign in with password",
  username: "Username",
  password: "Password",
  waitingForApproval: "Waiting for approval",
  quickConnectHelp: "In Jellyfin, open your profile → Quick Connect and enter this code.",
  jellyfinAddressFooter: "Use the address you open Jellyfin with. http:// works on your home network; anywhere else needs https://.",

  name: "Name (optional)",
  usernameOptional: "Username (optional)",
  save: "Save",
  webdavAddressFooter: "The address of the WebDAV share. Outside your home network it needs https://.",
  webdavSecurity: "On your home network http:// works; your password is sent unencrypted there. Use https:// when you can.",
  webdavKeepPassword: " Leave the password empty to keep the saved one.",

  /** Said by the dialogs when their sign-in or form code can't load (offline, or a newer version was deployed). */
  jellyfinCouldntSignIn: "Couldn't sign in. Check the address and try again.",
  webdavUnreachable: "Couldn't reach a WebDAV server at that address.",
  webdavCORS: "Couldn't read this server from the browser. It may be off, on another network, or not allow this site (CORS).",
} as const;

/** The browser footer around its "Help" link. */
export function footerWithHelp(text: string): { before: string; link: string; after: string } {
  const at = text.lastIndexOf("(see Help)");
  if (at < 0) return { before: text, link: "", after: "" };
  return { before: text.slice(0, at + "(see ".length), link: "Help", after: text.slice(at + "(see Help".length) };
}

export type RowKind = "jellyfin" | "plex" | "webdav" | "folder";
export interface RowState {
  text: string;
  /** Said in the problem colour. */
  problem: boolean;
  /** What tapping the line does: sign in again (Jellyfin and Plex: the add dialog; WebDAV: Edit), or ask for folder
   * access. */
  action?: "signIn" | "allowAccess";
}

/** A server row's line under its name, as native's rows: who and how many videos while it reads, else what's wrong.
 * `signedIn`: its token or password is here (a folder: its handle is). */
export function serverRowState(p: {
  kind: RowKind; userName?: string; host?: string; count?: number; status?: SourceReadStatus | undefined; signedIn: boolean;
  /** Plex: how the server is reached. */
  connection?: PlexConnectionKind | undefined;
}): RowState {
  const T = MEDIA_SERVERS_TEXT;
  const failed = p.status?.state === "failed" ? p.status.reason : undefined;
  const videos = videosValue(p.count ?? 0);
  switch (p.kind) {
    case "jellyfin":
      if (!p.signedIn || failed === "signIn") return { text: T.signInAgain, problem: true, action: "signIn" };
      if (failed) return { text: T.cantReach, problem: true };
      return { text: [p.userName, videos].filter(Boolean).join(" · "), problem: false };
    case "plex":
      if (!p.signedIn || failed === "signIn") return { text: T.signInAgain, problem: true, action: "signIn" };
      if (failed) return { text: T.cantReach, problem: true };
      return { text: plexConnectionName(p.connection), problem: false };
    case "webdav":
      if (!p.signedIn) return { text: T.tapToSignIn, problem: true, action: "signIn" };
      if (failed === "signIn") return { text: T.webdavWrongPassword, problem: true, action: "signIn" };
      if (failed) return { text: T.cantReach, problem: true };
      return { text: [p.userName, p.host, videos].filter(Boolean).join(" · "), problem: false };
    case "folder":
      if (!p.signedIn) return { text: FOLDER_TEXT.unreachable, problem: true };
      if (failed === "permission") return { text: T.allowAccess, problem: true, action: "allowAccess" };
      if (failed) return { text: FOLDER_TEXT.unreachable, problem: true };
      return { text: videos, problem: false };
  }
}

export const serverRowDetail = (p: Parameters<typeof serverRowState>[0]): string => serverRowState(p).text;
