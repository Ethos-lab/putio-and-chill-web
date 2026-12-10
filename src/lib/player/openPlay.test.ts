import { describe, expect, it, vi } from "vitest";
import type { LibraryEntry } from "../library";
import type { MediaSource } from "../mediaServers/types";
import { askFolderAccess, openPlay } from "./openPlay";
import { FOLDER_ACCESS_TEXT, GONE_TEXT, NOT_NOW_TEXT, NOT_SIGNED_IN_PUTIO, SERVER_SIGNED_OUT_TEXT } from "./playerText";

const putio = {} as never;
const jf = { id: -10, name: "e.mkv", startFrom: 0, source: { kind: "jellyfin", serverID: "s1", itemID: "i", fileKey: "-1" } } as LibraryEntry;
const dir = { id: -12, name: "f.mp4", startFrom: 0, source: { kind: "folder", sourceID: "f1", relativePath: "f.mp4", fileKey: "-1" } } as LibraryEntry;
const fakeLoad = () => {
  const playSourceFor = vi.fn((_e: unknown, id: number, d: { source?: MediaSource }) => ({ kind: d.source ? d.source.kind : "putio", id }) as never);
  return { playSourceFor, load: async () => ({ playSourceFor }) };
};

describe("opening a play", () => {
  it("put.io: its play, without asking for a server", async () => {
    const { playSourceFor, load } = fakeLoad();
    const sourceFor = vi.fn();
    const opened = await openPlay(undefined, 1005, { putio, isMain: () => true, load, sourceFor });
    expect(opened).toEqual({ play: { kind: "putio", id: 1005 } });
    expect(sourceFor).not.toHaveBeenCalled();
    expect(playSourceFor.mock.calls[0]![2]).toMatchObject({ putio, source: undefined });
  });
  it("a put.io file without put.io: Settings' words", async () => {
    expect(await openPlay(undefined, 1005, { isMain: () => true, ...fakeLoad() })).toEqual({ error: NOT_SIGNED_IN_PUTIO });
    expect(NOT_SIGNED_IN_PUTIO).toBe("Not signed in to put.io");
  });
  it("a server's file: its source, with no put.io needed", async () => {
    const source = { kind: "jellyfin" } as MediaSource;
    const sourceFor = vi.fn(async () => source);
    const opened = await openPlay(jf, -10, { isMain: () => true, ...fakeLoad(), sourceFor });
    expect(opened).toEqual({ play: { kind: "jellyfin", id: -10 } });
    expect(sourceFor).toHaveBeenCalledWith(jf);
  });
  it("a server without its sign-in, a folder without its handle, a file the library lost", async () => {
    const none = async () => undefined;
    expect(await openPlay(jf, -10, { isMain: () => true, ...fakeLoad(), sourceFor: none })).toEqual({ error: SERVER_SIGNED_OUT_TEXT });
    expect(await openPlay(dir, -12, { isMain: () => true, ...fakeLoad(), sourceFor: none })).toEqual({ error: FOLDER_ACCESS_TEXT.missing });
    expect(FOLDER_ACCESS_TEXT.missing).toBe("Can't reach this folder");
    expect(await openPlay(undefined, -10, { isMain: () => true, ...fakeLoad() })).toEqual({ error: GONE_TEXT });
  });
  it("the code doesn't load, or the registry fails: try again later", async () => {
    expect(await openPlay(undefined, 1005, { putio, isMain: () => true, load: async () => { throw new Error("chunk"); } })).toEqual({ error: NOT_NOW_TEXT });
    expect(await openPlay(jf, -10, { isMain: () => true, ...fakeLoad(), sourceFor: async () => { throw new Error("idb"); } })).toEqual({ error: NOT_NOW_TEXT });
  });
});

describe("Allow access", () => {
  it("asks at once (the click's gesture) and says granted", async () => {
    let asked = false;
    const pending = askFolderAccess(async () => { asked = true; return true; });
    expect(asked).toBe(true); // called before any await
    expect(await pending).toBe("granted");
  });
  it("refused, failed or nothing to ask: points to Settings → Media Servers", async () => {
    expect(await askFolderAccess(async () => false)).toBe(FOLDER_ACCESS_TEXT.refused);
    expect(await askFolderAccess(async () => { throw new Error("no gesture"); })).toBe(FOLDER_ACCESS_TEXT.refused);
    expect(await askFolderAccess(undefined)).toBe(FOLDER_ACCESS_TEXT.refused);
    expect(FOLDER_ACCESS_TEXT.refused).toBe("Can't reach this folder. Allow access in Settings → Media Servers.");
  });
});
