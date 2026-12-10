/** The player's words (spec 2.14 where it has them), in one place. No imports beyond the folder words: the player and
 * the lazy play source both use it. */
import { FOLDER_TEXT } from "../mediaServers/folders/text";

/** As Settings' account card. */
export const NOT_SIGNED_IN_PUTIO = "Not signed in to put.io";
export const couldNotStreamText = (server: string) => `${server} couldn't stream this video right now.`;
export const cantPlayFromText = (kind: "plex" | "jellyfin") => `This browser can't play from ${kind === "plex" ? "Plex" : "Jellyfin"}.`;
export const WEBDAV_SIGN_IN_TEXT = "This browser can't sign in to this WebDAV server for video. Try Chrome, Edge or Safari, or allow reading without a password on your home network.";
export const FORMAT_TEXT = "This file's format doesn't play in a browser. Plex and Jellyfin convert videos; plain files play only in formats the browser knows, like MP4.";
/** put.io's, as before this part. */
export const PUTIO_BROWSER_TEXT = "This browser can't play put.io streams.";
export const CANT_PLAY_IN_BROWSER_TEXT = "This video can't play in the browser.";
/** Not in 2.14: a server's file the library no longer has, and a server without its sign-in (the plan's words). */
export const GONE_TEXT = "This video isn't in your library any more.";
export const SERVER_SIGNED_OUT_TEXT = "This library isn't signed in. Sign in again in Settings → Media Servers.";
/** Not in 2.14: the player's code didn't load (a stale deploy, offline). */
export const NOT_NOW_TEXT = "This video can't play right now. Try again.";
/** A folder the browser must be asked about again: its words, the button, and what's left when it's refused. */
export const FOLDER_ACCESS_TEXT = {
  needed: FOLDER_TEXT.unreachable,
  button: FOLDER_TEXT.allow,
  refused: `${FOLDER_TEXT.unreachable}. Allow access in Settings → Media Servers.`,
  /** Its handle is gone (the browser's storage was cleared). */
  missing: FOLDER_TEXT.unreachable,
};
