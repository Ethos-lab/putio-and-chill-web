// index.test.ts
import { beforeEach, describe, expect, it } from "vitest";
import { memoryLocalStorage } from "../../testStorage";
import { OUT_OF_STEPS_MS } from "./cache";
import { CHAPTER_CACHE_FILES, cachedChapters, clearChapters, containerOf, fileChapters, toMarks } from "./index";
import { mkvWithChapters, mp4WithChapters, servingFetch } from "./sampleFiles";

beforeEach(() => { memoryLocalStorage(); });

describe("file chapters", () => {
  it("knows the containers it reads", () => {
    expect(containerOf("Show.S01E01.mkv")).toBe("mkv");
    expect(containerOf("a.webm")).toBe("mkv");
    expect(containerOf("Movie.MP4")).toBe("mp4");
    expect(containerOf("a.m4v")).toBe("mp4");
    expect(containerOf("a.avi")).toBeUndefined();
    expect(containerOf("noext", "video/x-matroska")).toBe("mkv");
  });
  it("turns chapters into marks with lengths", () => {
    expect(toMarks([{ name: "A", start: 0, end: 30 }, { name: "B", start: 30 }, { name: "C", start: 100 }], 400))
      .toEqual([{ name: "A", start: 0, duration: 30 }, { name: "B", start: 30, duration: 70 }, { name: "C", start: 100, duration: 300 }]);
    expect(toMarks([{ name: "C", start: 100 }])).toEqual([{ name: "C", start: 100, duration: 0 }]);
  });
  it("reads once and caches; [] for a container it doesn't read", async () => {
    const fetch = servingFetch("u", mkvWithChapters([{ name: "Intro", start: 0, end: 30 }]));
    const file = { id: 7, name: "x.mkv" };
    expect(await fileChapters(file, async () => "u", fetch, 1)).toHaveLength(1);
    expect(await fileChapters(file, async () => { throw new Error("not asked"); }, fetch, 2)).toHaveLength(1);
    expect(await fileChapters({ id: 8, name: "x.avi" }, async () => { throw new Error("not asked"); })).toEqual([]);
    expect(cachedChapters(8)).toEqual([]);
  });
  it("doesn't cache a failure", async () => {
    await expect(fileChapters({ id: 9, name: "x.mkv" }, async () => "u", servingFetch("u", new Uint8Array(0), { ignoreRange: true }))).rejects.toThrow();
    expect(cachedChapters(9)).toBeUndefined();
  });
  it("keeps the newest 200 files and forgets them all at sign-out", async () => {
    for (let id = 1; id <= CHAPTER_CACHE_FILES + 1; id++) await fileChapters({ id, name: "x.avi" }, async () => "u", undefined, id);
    expect(cachedChapters(1)).toBeUndefined();
    expect(cachedChapters(CHAPTER_CACHE_FILES + 1)).toEqual([]);
    clearChapters();
    expect(cachedChapters(CHAPTER_CACHE_FILES + 1)).toBeUndefined();
  });
  it("caches [] for a file that isn't Matroska and for an offset past the end, but not a network failure", async () => {
    expect(await fileChapters({ id: 20, name: "x.mkv" }, async () => "u", servingFetch("u", new Uint8Array(100)), 1)).toEqual([]);
    expect(cachedChapters(20)).toEqual([]);
    const past = (async () => new Response("", { status: 416 })) as typeof fetch;
    expect(await fileChapters({ id: 21, name: "x.mp4" }, async () => "u", past, 1)).toEqual([]);
    expect(cachedChapters(21)).toEqual([]);
    const down = (async () => { throw new TypeError("offline"); }) as typeof fetch;
    await expect(fileChapters({ id: 22, name: "x.mkv" }, async () => "u", down, 1)).rejects.toThrow("offline");
    expect(cachedChapters(22)).toBeUndefined();
    const hung = ((_: unknown, init?: RequestInit) => new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch;
    const controller = new AbortController();
    const pending = fileChapters({ id: 23, name: "x.mkv" }, async () => "u", hung, 1, controller.signal);
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toThrow();
    expect(cachedChapters(23)).toBeUndefined();
  });
  it("remembers a file the box budget ran out on as none for a day, then reads it again", async () => {
    const bytes = mp4WithChapters([{ name: "A", start: 0 }], { leadingBoxes: 40 });
    let reads = 0;
    const inner = servingFetch("u", bytes);
    const counting = ((input: RequestInfo | URL, init?: RequestInit) => { reads += 1; return inner(input, init); }) as typeof fetch;
    expect(await fileChapters({ id: 40, name: "x.mp4" }, async () => "u", counting, 1)).toEqual([]);
    const first = reads;
    expect(first).toBeGreaterThan(0);
    expect(cachedChapters(40, 2)).toEqual([]);
    expect(await fileChapters({ id: 40, name: "x.mp4" }, async () => "u", counting, 1000)).toEqual([]);
    expect(reads).toBe(first); // answered from the cache
    expect(cachedChapters(40, 1 + OUT_OF_STEPS_MS)).toBeUndefined();
    await fileChapters({ id: 40, name: "x.mp4" }, async () => "u", counting, 1 + OUT_OF_STEPS_MS);
    expect(reads).toBeGreaterThan(first);
  });
  it("treats a malformed stored entry as missing and never throws", () => {
    for (const bad of [{ at: 1, chapters: "x" }, { at: 1, chapters: { length: 3 } }, { at: 1 }, null, 5, "s"]) {
      localStorage.setItem("pc.chapters.v1", JSON.stringify({ 7: bad }));
      expect(cachedChapters(7)).toBeUndefined();
    }
    localStorage.setItem("pc.chapters.v1", JSON.stringify([1, 2]));
    expect(cachedChapters(7)).toBeUndefined();
    localStorage.setItem("pc.chapters.v1", "null");
    expect(cachedChapters(7)).toBeUndefined();
    localStorage.setItem("pc.chapters.v1", JSON.stringify({ 7: { at: 1, chapters: [{ name: "A", start: 0 }, { name: 5, start: 1 }, { name: "B", start: "x" }, null, { name: "C", start: 9, end: 20 }] } }));
    expect(cachedChapters(7)).toEqual([{ name: "A", start: 0 }, { name: "C", start: 9, end: 20 }]);
  });
  it("stores nothing from a read that was under way at sign-out", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const inner = servingFetch("u", mkvWithChapters([{ name: "Intro", start: 0 }]));
    const slow = (async (input: RequestInfo | URL, init?: RequestInit) => { await gate; return inner(input, init); }) as typeof fetch;
    const pending = fileChapters({ id: 30, name: "x.mkv" }, async () => "u", slow, 1);
    clearChapters();
    release();
    expect(await pending).toHaveLength(1);
    expect(cachedChapters(30)).toBeUndefined();
  });
});
