import { describe, expect, it } from "vitest";
import { addedAnnouncement, CHOICE_TEXT, choicesInput, libraryChoices } from "./libraryChoices";
import type { MediaServers } from "./store";

describe("library choices", () => {
  it("nothing added", () => {
    expect(libraryChoices({ jellyfin: [], webdav: [], folders: [], includeFolders: true })).toEqual([
      { kind: "putio", isAdded: false }, { kind: "plex", isAdded: false }, { kind: "jellyfin", isAdded: false },
      { kind: "webdav", isAdded: false }, { kind: "folder", isAdded: false },
    ]);
  });
  it("names, Connected, and counts", () => {
    const c = libraryChoices({ putio: "", plex: "alex-plex", jellyfin: ["Home"], webdav: ["NAS", "Pi"], folders: ["A", "B", "C"], includeFolders: true });
    expect(c.map((x) => x.detail)).toEqual(["Connected", "alex-plex", "Home", "2 servers", "3 folders"]);
    expect(c.every((x) => x.isAdded)).toBe(true);
  });
  it("no folder card where folders can't be kept", () => {
    expect(libraryChoices({ jellyfin: [], webdav: [], folders: [], includeFolders: false }).map((x) => x.kind)).toEqual(["putio", "plex", "jellyfin", "webdav"]);
  });
  it("card lines", () => {
    expect(CHOICE_TEXT.putio).toEqual({ title: "put.io", line: "Cloud downloads" });
    expect(CHOICE_TEXT.plex.line).toBe("Your Plex servers");
    expect(CHOICE_TEXT.jellyfin.line).toBe("Your Jellyfin server");
    expect(CHOICE_TEXT.webdav.line).toBe("A NAS or computer");
    expect(CHOICE_TEXT.folder).toEqual({ title: "Folder", line: "On this computer" });
  });
  // Native's LibraryChoicesTests.addedOnesSayWhoOrHowMany.
  it("added ones say who or how many (native)", () => {
    const c = libraryChoices({ putio: "amir", plex: "amir_plex", jellyfin: ["Home", "Cabin"], webdav: ["NAS"], folders: ["Movies", "Shows", "Kids"], includeFolders: true });
    expect(c.map((x) => x.detail)).toEqual(["amir", "amir_plex", "2 servers", "NAS", "3 folders"]);
  });
});

describe("the cards' input from this browser", () => {
  const list: MediaServers = {
    version: 1,
    jellyfin: [{ serverID: "j1", name: "Home", address: "https://jf.example", userID: "u", userName: "alex" }],
    plexAccount: { username: "alex-plex", uuid: "p" },
    plexServers: [],
    webdav: [{ id: "w1", name: "NAS", address: "https://dav.example", hasPassword: false }],
    folders: [{ id: "f1", name: "Movies" }, { id: "f2", name: "Shows" }],
  };
  it("put.io: its name once read, \"\" (Connected) while it loads, nothing when signed out", () => {
    expect(choicesInput(list, { signedIn: true, name: "Alex" }, true).putio).toBe("Alex");
    expect(choicesInput(list, { signedIn: true }, true).putio).toBe("");
    expect(choicesInput(list, { signedIn: false, name: "Alex" }, true).putio).toBeUndefined();
  });
  it("the Plex account's name and each list's names", () => {
    const input = choicesInput(list, { signedIn: false }, false);
    expect(input).toEqual({ plex: "alex-plex", jellyfin: ["Home"], webdav: ["NAS"], folders: ["Movies", "Shows"], includeFolders: false });
    expect(libraryChoices(input).map((c) => c.detail)).toEqual([undefined, "alex-plex", "Home", "NAS"]);
  });
  it("Plex servers alone (no account) don't make the card added", () => {
    const input = choicesInput({ ...list, plexAccount: undefined }, { signedIn: false }, true);
    expect(input.plex).toBeUndefined();
  });
});

describe("the announcement when a card is added", () => {
  const none = libraryChoices({ jellyfin: [], webdav: [], folders: [], includeFolders: true });
  it("names the card just added and what it now says", () => {
    const after = libraryChoices({ jellyfin: ["Home"], webdav: [], folders: [], includeFolders: true });
    expect(addedAnnouncement(none, after)).toBe("Jellyfin, Home");
  });
  it("put.io while its name loads, then nothing more when the name arrives", () => {
    const loading = libraryChoices({ putio: "", jellyfin: [], webdav: [], folders: [], includeFolders: true });
    expect(addedAnnouncement(none, loading)).toBe("put.io, Connected");
    const named = libraryChoices({ putio: "Alex", jellyfin: [], webdav: [], folders: [], includeFolders: true });
    expect(addedAnnouncement(loading, named)).toBeUndefined();
  });
  it("a second server of a kind already added: the new count", () => {
    const one = libraryChoices({ jellyfin: [], webdav: ["NAS"], folders: [], includeFolders: true });
    const two = libraryChoices({ jellyfin: [], webdav: ["NAS", "Pi"], folders: [], includeFolders: true });
    expect(addedAnnouncement(one, two)).toBe("WebDAV, 2 servers");
  });
  it("nothing changed, or something went: nothing to say", () => {
    expect(addedAnnouncement(none, none)).toBeUndefined();
    const one = libraryChoices({ jellyfin: ["Home"], webdav: [], folders: [], includeFolders: true });
    expect(addedAnnouncement(one, none)).toBeUndefined();
  });
});
