import { describe, expect, it } from "vitest";
import { JELLYFIN_TEXT } from "../../lib/mediaServers/jellyfin/signIn";
import { WEBDAV_TEXT } from "../../lib/mediaServers/webdav/source";
import {
  footerWithHelp, librariesValue, MEDIA_SERVERS_TEXT, plexConnectionKind, plexConnectionName, serverRowDetail, serverRowState, videosValue,
} from "./text";

describe("Media Servers text", () => {
  it("counts", () => {
    expect(librariesValue(1)).toBe("1 library");
    expect(librariesValue(3)).toBe("3 libraries");
    expect(librariesValue(0)).toBe("0 libraries");
    expect(videosValue(1)).toBe("1 video");
    expect(videosValue(0)).toBe("0 videos");
  });
  it("Plex connections", () => {
    expect([plexConnectionName("local"), plexConnectionName("remote"), plexConnectionName("relay"), plexConnectionName(undefined)]).toEqual(["Local", "Remote", "Relay", "Not connected yet"]);
  });
  it("how a Plex server is reached: the address in use, relay before local (native's PlexEndpoint.kind)", () => {
    const connections = [
      { uri: "https://a.plex.direct:32400", isLocal: true, isRelay: false },
      { uri: "https://b.plex.direct:32400", isLocal: false, isRelay: false },
      { uri: "https://c.plex.direct:8443", isLocal: true, isRelay: true },
    ];
    const record = (connection?: string) => ({ serverID: "p", name: "Living Room", connections, isHidden: false, ...(connection ? { connection } : {}) });
    expect(plexConnectionKind(record("https://a.plex.direct:32400"))).toBe("local");
    expect(plexConnectionKind(record("https://b.plex.direct:32400"))).toBe("remote");
    expect(plexConnectionKind(record("https://c.plex.direct:8443"))).toBe("relay");
    expect(plexConnectionKind(record())).toBeUndefined();
    expect(plexConnectionKind(record("https://gone.plex.direct"))).toBeUndefined();
  });
  it("a row's detail", () => {
    expect(serverRowDetail({ kind: "jellyfin", userName: "alex", count: 12, signedIn: true })).toBe("alex · 12 videos");
    expect(serverRowDetail({ kind: "jellyfin", userName: "alex", count: 12, signedIn: false })).toBe("Not signed in. Sign in again.");
    expect(serverRowDetail({ kind: "jellyfin", userName: "alex", count: 12, signedIn: true, status: { state: "failed", reason: "unreachable", at: 1 } })).toBe("Can't reach this server");
    expect(serverRowDetail({ kind: "webdav", host: "dav.example.com", count: 2, signedIn: false })).toBe("Not signed in. Tap to sign in.");
    expect(serverRowDetail({ kind: "folder", count: 3, signedIn: true, status: { state: "failed", reason: "permission", at: 1 } })).toBe("Allow access");
  });
  it("a row's state: what it says, whether that's a problem, and what tapping it does", () => {
    expect(serverRowState({ kind: "jellyfin", userName: "alex", count: 1, signedIn: true, status: { state: "read", at: 1 } })).toEqual({ text: "alex · 1 video", problem: false });
    expect(serverRowState({ kind: "jellyfin", userName: "alex", signedIn: true })).toEqual({ text: "alex · 0 videos", problem: false });
    expect(serverRowState({ kind: "jellyfin", userName: "alex", signedIn: true, status: { state: "failed", reason: "signIn", at: 1 } }))
      .toEqual({ text: "Not signed in. Sign in again.", problem: true, action: "signIn" });
    expect(serverRowState({ kind: "jellyfin", signedIn: false })).toEqual({ text: "Not signed in. Sign in again.", problem: true, action: "signIn" });
    expect(serverRowState({ kind: "webdav", host: "dav.example.com", count: 2, signedIn: true })).toEqual({ text: "dav.example.com · 2 videos", problem: false });
    expect(serverRowState({ kind: "webdav", userName: "alex", host: "nas.local:5005", count: 2, signedIn: true }).text).toBe("alex · nas.local:5005 · 2 videos");
    expect(serverRowState({ kind: "webdav", host: "dav.example.com", signedIn: false })).toEqual({ text: "Not signed in. Tap to sign in.", problem: true, action: "signIn" });
    expect(serverRowState({ kind: "webdav", host: "h", signedIn: true, status: { state: "failed", reason: "signIn", at: 1 } }))
      .toEqual({ text: "Wrong username or password. Tap to change it.", problem: true, action: "signIn" });
    expect(serverRowState({ kind: "webdav", host: "h", signedIn: true, status: { state: "failed", reason: "unreachable", at: 1 } }))
      .toEqual({ text: "Can't reach this server", problem: true });
    expect(serverRowState({ kind: "folder", count: 3, signedIn: true })).toEqual({ text: "3 videos", problem: false });
    expect(serverRowState({ kind: "folder", count: 3, signedIn: true, status: { state: "failed", reason: "permission", at: 1 } }))
      .toEqual({ text: "Allow access", problem: true, action: "allowAccess" });
    expect(serverRowState({ kind: "folder", signedIn: true, status: { state: "failed", reason: "unreachable", at: 1 } })).toEqual({ text: "Can't reach this folder", problem: true });
    expect(serverRowState({ kind: "folder", signedIn: false })).toEqual({ text: "Can't reach this folder", problem: true });
    expect(serverRowState({ kind: "plex", connection: "remote", signedIn: true })).toEqual({ text: "Remote", problem: false });
    expect(serverRowState({ kind: "plex", signedIn: true })).toEqual({ text: "Not connected yet", problem: false });
    expect(serverRowState({ kind: "plex", connection: "local", signedIn: true, status: { state: "failed", reason: "unreachable", at: 1 } })).toEqual({ text: "Can't reach this server", problem: true });
    expect(serverRowState({ kind: "plex", connection: "local", signedIn: false })).toEqual({ text: "Not signed in. Sign in again.", problem: true, action: "signIn" });
  });
  it("native's texts, verbatim", () => {
    expect(MEDIA_SERVERS_TEXT.footer).toBe("Titles in more than one library play from the one you watched last.");
    expect(MEDIA_SERVERS_TEXT.plexFooter).toBe("Hidden servers leave your library; their watch progress comes back from Plex when you show them again.");
    expect(MEDIA_SERVERS_TEXT.removePlexTitle).toBe("Remove your Plex account?");
    expect(MEDIA_SERVERS_TEXT.removePlexBody).toBe("Its servers' videos leave your library. You can add it again later.");
    expect(MEDIA_SERVERS_TEXT.removeTitle("NAS")).toBe("Remove NAS?");
    expect(MEDIA_SERVERS_TEXT.removeBody).toBe("Its videos leave your library. You can add it again later.");
    expect(MEDIA_SERVERS_TEXT.removeFolderBody).toBe("Its videos leave your library. Files stay where they are.");
    expect(MEDIA_SERVERS_TEXT.webdavSecurity).toBe("On your home network http:// works; your password is sent unencrypted there. Use https:// when you can.");
    expect(MEDIA_SERVERS_TEXT.webdavKeepPassword).toBe(" Leave the password empty to keep the saved one.");
    expect(MEDIA_SERVERS_TEXT.foldersUnsupported).toBe("Folders need Chrome or Edge on a computer. Other browsers can't keep access to a folder.");
    expect(MEDIA_SERVERS_TEXT.jellyfinAddressFooter).toBe("Use the address you open Jellyfin with. http:// works on your home network; anywhere else needs https://.");
    expect(MEDIA_SERVERS_TEXT.webdavAddressFooter).toBe("The address of the WebDAV share. Outside your home network it needs https://.");
    expect(MEDIA_SERVERS_TEXT.quickConnectHelp).toBe("In Jellyfin, open your profile → Quick Connect and enter this code.");
    expect(MEDIA_SERVERS_TEXT.browserFooter).toBe("Putio & Chill talks to your servers from this browser; nothing goes through our servers. Addresses need https://, except home-network addresses in Chrome and Edge, which ask first. WebDAV servers must allow this site (see Help).");
    expect([MEDIA_SERVERS_TEXT.addJellyfin, MEDIA_SERVERS_TEXT.addPlex, MEDIA_SERVERS_TEXT.addWebDAV, MEDIA_SERVERS_TEXT.addFolder])
      .toEqual(["Add Jellyfin Server", "Add Plex Account", "Add WebDAV Server", "Add Folder"]);
    expect([MEDIA_SERVERS_TEXT.showInLibrary, MEDIA_SERVERS_TEXT.removeAccount, MEDIA_SERVERS_TEXT.allowAccess]).toEqual(["Show in Library", "Remove Account", "Allow access"]);
    expect(MEDIA_SERVERS_TEXT.signedInAs("alex")).toBe("Signed in as alex");
    expect(MEDIA_SERVERS_TEXT.signedIn).toBe("Signed in");
    expect(MEDIA_SERVERS_TEXT.webdavWrongPassword).toBe("Wrong username or password. Tap to change it.");
    expect([MEDIA_SERVERS_TEXT.editWebDAV, MEDIA_SERVERS_TEXT.tryAgain]).toEqual(["Edit WebDAV Server", "Try Again"]);
  });
  it("what's said when a change or a dialog's code can't be made or loaded", () => {
    expect(MEDIA_SERVERS_TEXT.changeFailed).toBe("Couldn't change your media servers. Try again.");
    // The dialogs say their own failure before the sign-in or form code loads (it may be what failed to load).
    expect(MEDIA_SERVERS_TEXT.jellyfinCouldntSignIn).toBe(JELLYFIN_TEXT.couldntSignIn);
    expect(MEDIA_SERVERS_TEXT.webdavUnreachable).toBe("Couldn't reach a WebDAV server at that address.");
    expect(MEDIA_SERVERS_TEXT.webdavCORS).toBe(WEBDAV_TEXT.cors);
  });
  it("the browser footer's Help is a link; the words around it stay as they are", () => {
    expect(footerWithHelp(MEDIA_SERVERS_TEXT.browserFooter)).toEqual({
      before: "Putio & Chill talks to your servers from this browser; nothing goes through our servers. Addresses need https://, except home-network addresses in Chrome and Edge, which ask first. WebDAV servers must allow this site (see ",
      link: "Help",
      after: ").",
    });
    expect(footerWithHelp("No help here.")).toEqual({ before: "No help here.", link: "", after: "" });
  });
});
