import { afterEach, describe, expect, it, vi } from "vitest";
import { FOLDER_RULES } from "../folderRules";
import { nativeSourceID, webIDOf } from "../sourceID";
import { FOLDER_TEXT } from "./access";
import { FOLDER_FILES, fakeFolder } from "./fakeHandles";
import { FolderPermissionError, FolderSource, walkFolder } from "./source";

const record = { id: "f1", name: "Media" };
const make = (files = FOLDER_FILES) => { const tree = fakeFolder("Media", files); return { tree, source: new FolderSource({ record, handle: tree.root }) }; };
const read = async (source: FolderSource) => (await source.libraryRead(new AbortController().signal));
const flash = async () => (await read(make().source)).items.find((i) => i.entry.name === "Flash Gordon S01E01.mp4")!.entry;

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("walkFolder", () => {
  it("finds the videos and their subtitles, leaving out hidden, skipped and too deep ones", async () => {
    const { videos, complete } = await walkFolder(fakeFolder("Media", FOLDER_FILES).root);
    expect(complete).toBe(true);
    expect(videos.map((v) => v.path).sort()).toEqual(["Movies/Sintel (2010)/Sintel (2010).mp4", "Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4"]);
    expect(videos.find((v) => v.path.startsWith("Movies"))!.subtitles).toEqual(["Movies/Sintel (2010)/Sintel (2010).en.srt"]);
    expect(videos.find((v) => v.path.startsWith("Movies"))!.size).toBe(20);
  });
  it("stops at the most entries visited, incomplete", async () => {
    const walk = await walkFolder(fakeFolder("Media", FOLDER_FILES).root, { maxVisited: 3 });
    expect(walk.complete).toBe(false);
    expect(FOLDER_RULES.maxVisited).toBe(100_000);
  });
  it("stops at the most videos, incomplete", async () => {
    const walk = await walkFolder(fakeFolder("Media", FOLDER_FILES).root, { maxFiles: 1 });
    expect(walk.videos).toHaveLength(1);
    expect(walk.complete).toBe(false);
  });
  it("reads the top and six levels below it", async () => {
    const walk = await walkFolder(fakeFolder("Media", { "a/b/c/d/e/f/ok.mp4": "x", "a/b/c/d/e/f/g/no.mp4": "x" }).root);
    expect(walk.videos.map((v) => v.path)).toEqual(["a/b/c/d/e/f/ok.mp4"]);
  });
  it("a folder that can't be read is passed over; the top failing throws", async () => {
    const tree = fakeFolder("Media", FOLDER_FILES);
    tree.failReading("Shows");
    const walk = await walkFolder(tree.root);
    expect(walk.videos).toHaveLength(1);
    expect(walk.complete).toBe(false);
    const top = fakeFolder("Media", FOLDER_FILES);
    top.permission.state = "denied";
    top.failReading("");
    await expect(walkFolder(top.root)).rejects.toThrow(FOLDER_TEXT.unreachable);
  });
  it("samples are left out; a big file named so isn't one", async () => {
    const files = { "m/sample-movie.mkv": "x", "m/Movie.mkv": "x" };
    expect((await walkFolder(fakeFolder("Media", files).root)).videos.map((v) => v.path)).toEqual(["m/Movie.mkv"]);
  });
  it("stops at the time budget (60 s from the start), keeping what it found, incomplete", async () => {
    let t = 0;
    const tree = fakeFolder("Media", FOLDER_FILES);
    const walk = await walkFolder(tree.root, {}, undefined);
    expect(walk.videos).toHaveLength(2);
    const timed = await walkFolder(tree.root, { now: () => { const v = t; t += 20_000; return v; } });
    expect(timed.complete).toBe(false);
    expect(timed.videos.length).toBeLessThan(2);
    const slow = await walkFolder(fakeFolder("Media", FOLDER_FILES).root, { budgetMs: 0 });
    expect(slow).toEqual({ videos: [], complete: false });
  });
  it("the caller's abort goes through", async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(walkFolder(fakeFolder("Media", FOLDER_FILES).root, {}, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("FolderSource", () => {
  it("is a folder source without transcode or markers", () => {
    const { source } = make();
    expect([source.kind, source.key, source.displayName, source.canTranscode, source.canHaveMarkers]).toEqual(["folder", "dir:f1", "Media", false, false]);
  });
  it("libraryRead: native ids, folder names as put.io's, no leading slash", async () => {
    const lib = await read(make().source);
    expect(lib.complete).toBe(true);
    const e = lib.items.find((i) => i.entry.name === "Flash Gordon S01E01.mp4")!.entry;
    const path = "Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4";
    expect(e.id).toBe(webIDOf(await nativeSourceID(`dir:f1:${path}`)));
    expect(e.source).toMatchObject({ kind: "folder", sourceID: "f1", relativePath: path });
    expect([e.folderName, e.grandparentName]).toEqual(["Season 01", "Flash Gordon"]);
    expect(e.createdAt).toBe("2025-10-09T08:53:20");
    expect(lib.items.every((i) => i.entry.source?.kind === "folder")).toBe(true);
  });
  it("ids use the NFC path, the name is NFC", async () => {
    const lib = await read(make({ "Amélie/Amélie.mkv": "x" }).source);
    expect(lib.items[0]!.entry.name).toBe("Amélie.mkv");
    expect(lib.items[0]!.entry.id).toBe(webIDOf(await nativeSourceID("dir:f1:Amélie/Amélie.mkv")));
  });
  it("libraryRead without permission rejects with FolderPermissionError", async () => {
    const { tree, source } = make();
    tree.permission.state = "prompt";
    await expect(read(source)).rejects.toBeInstanceOf(FolderPermissionError);
  });
  it("stream without permission (a reload): FolderPermissionError, nothing opened", async () => {
    const create = vi.spyOn(URL, "createObjectURL");
    const { tree, source } = make();
    const entry = (await read(source)).items[0]!.entry;
    for (const state of ["prompt", "denied"] as const) {
      tree.permission.state = state;
      await expect(source.stream(entry)).rejects.toBeInstanceOf(FolderPermissionError);
    }
    expect(create).not.toHaveBeenCalled();
  });
  it("stream refused by the browser (NotAllowedError, SecurityError): FolderPermissionError", async () => {
    const { tree, source } = make();
    const entry = (await read(source)).items[0]!.entry;
    for (const name of ["NotAllowedError", "SecurityError"]) {
      vi.spyOn(tree.root, "getDirectoryHandle").mockRejectedValueOnce(new DOMException("No.", name));
      await expect(source.stream(entry)).rejects.toBeInstanceOf(FolderPermissionError);
    }
    // A file that's gone is not a permission matter.
    vi.spyOn(tree.root, "getDirectoryHandle").mockRejectedValueOnce(new DOMException("Gone.", "NotFoundError"));
    await expect(source.stream(entry)).rejects.not.toBeInstanceOf(FolderPermissionError);
  });
  it("askAccess asks the browser (the click) and says whether it was allowed", async () => {
    const { tree, source } = make();
    tree.permission.state = "prompt";
    tree.permission.grant = false;
    expect(await source.askAccess()).toBe(false);
    tree.permission.grant = true;
    expect(await source.askAccess()).toBe(true);
    expect(tree.permission.state).toBe("granted");
  });
  it("stream is a blob address that release revokes", async () => {
    const create = vi.fn(() => "blob:abc");
    const revoke = vi.fn();
    vi.spyOn(URL, "createObjectURL").mockImplementation(create);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(revoke);
    const { source } = make();
    const entry = (await read(source)).items[0]!.entry;
    const stream = await source.stream(entry);
    expect(stream).toMatchObject({ type: "file", url: "blob:abc" });
    expect(create).toHaveBeenCalledWith(expect.any(File));
    if (stream.type === "file") stream.release?.();
    expect(revoke).toHaveBeenCalledWith("blob:abc");
  });
  it("rangeRead answers Range reads with a 206 from the file", async () => {
    const { source } = make();
    const entry = (await read(source)).items.find((i) => i.entry.name === "Sintel (2010).mp4")!.entry;
    const access = (await source.rangeRead(entry))!;
    expect(await access.originalURL()).toBe("folder://local/Movies/Sintel%20(2010)/Sintel%20(2010).mp4");
    const res = await access.fetch(new Request("http://x/", { headers: { Range: "bytes=2-5" } }));
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe("bytes 2-5/20");
    expect(await res.text()).toBe("2345");
    const tail = await access.fetch("folder://x", { headers: { Range: "bytes=15-" } });
    expect(await tail.text()).toBe("fghij");
    expect((await access.fetch("folder://x", { headers: { Range: "bytes=15-99" } })).headers.get("Content-Range")).toBe("bytes 15-19/20");
  });
  it("a failed range read isn't cached: the next one tries again", async () => {
    const tree = fakeFolder("Media", FOLDER_FILES);
    const source = new FolderSource({ record, handle: tree.root });
    const entry = (await read(source)).items.find((i) => i.entry.name === "Sintel (2010).mp4")!.entry;
    const access = (await source.rangeRead(entry))!;
    let failing = true;
    const handle = tree.root as unknown as { getDirectoryHandle: (n: string) => Promise<FileSystemDirectoryHandle> };
    const getDir = handle.getDirectoryHandle;
    handle.getDirectoryHandle = async (n) => { if (failing) throw new Error("transient"); return getDir(n); };
    await expect(access.fetch("folder://x", { headers: { Range: "bytes=0-1" } })).rejects.toThrow("transient");
    failing = false;
    expect(await (await access.fetch("folder://x", { headers: { Range: "bytes=0-1" } })).text()).toBe("01");
  });
  it("subtitles list the sidecars and subtitleText reads them", async () => {
    const { source } = make();
    const entry = (await read(source)).items.find((i) => i.entry.name === "Sintel (2010).mp4")!.entry;
    const subs = await source.subtitles(entry);
    expect(subs).toEqual([expect.objectContaining({ id: "Movies/Sintel (2010)/Sintel (2010).en.srt", language: "en", embedded: false })]);
    expect(await source.subtitleText(entry, subs[0]!.id)).toContain("Hello");
    await expect(source.subtitleText(entry, "Movies/Sintel (2010)/Sintel (2010).nfo")).rejects.toThrow();
  });
  it("another folder's entry is refused; no watch state, no markers", async () => {
    const { source } = make();
    const entry = await flash();
    const other = new FolderSource({ record: { id: "f2", name: "Other" }, handle: fakeFolder("Other", {}).root });
    await expect(other.stream(entry)).rejects.toThrow();
    expect(await source.position(await flash(), new AbortController().signal)).toBeUndefined();
    expect(await source.introRange("x")).toBeUndefined();
    expect(await source.creditsStart("x")).toBeUndefined();
    await expect(source.report({ type: "played" }, entry)).resolves.toBeUndefined();
  });
});
