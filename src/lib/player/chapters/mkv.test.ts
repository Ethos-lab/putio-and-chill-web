// mkv.test.ts
import { describe, expect, it } from "vitest";
import { mkvChapters } from "./mkv";
import { rangeReader } from "./rangeReader";
import { mkvWithChapters, mkvWithEditions, servingFetch } from "./sampleFiles";

const URL = "https://dl.example/v.mkv";
const read = (bytes: Uint8Array) => rangeReader(URL, servingFetch(URL, bytes));
const four = [{ name: "Intro", start: 20, end: 50 }, { name: "Part 1", start: 50 }, { name: "Part 2", start: 200 }, { name: "Credits", start: 380, end: 420 }];

describe("Matroska chapters", () => {
  it("reads Chapters inside the first 64 KiB", async () => {
    const chapters = await mkvChapters(read(mkvWithChapters(four)));
    expect(chapters).toEqual([{ name: "Intro", start: 20, end: 50 }, { name: "Part 1", start: 50 }, { name: "Part 2", start: 200 }, { name: "Credits", start: 380, end: 420 }]);
  });
  it("follows the SeekHead to Chapters past the head, reading only what it needs", async () => {
    const bytes = mkvWithChapters(four, { viaSeekHead: true, padding: 200_000 });
    const fetch = servingFetch(URL, bytes);
    expect((await mkvChapters(rangeReader(URL, fetch))).map((c) => c.name)).toEqual(["Intro", "Part 1", "Part 2", "Credits"]);
    expect(fetch.requests).toHaveLength(3);
    expect(fetch.requests[0]).toBe("bytes=0-65535");
  });
  it("uses the default edition and skips hidden and ordered ones and hidden chapters", async () => {
    const bytes = mkvWithEditions([
      { chapters: [{ name: "Ordered", start: 0 }], ordered: true, isDefault: true },
      { chapters: [{ name: "Hidden", start: 0 }], hidden: true },
      { chapters: [{ name: "First", start: 0 }] },
      { chapters: [{ name: "Default", start: 1 }, { name: "Secret", start: 2, hidden: true }], isDefault: true },
    ]);
    expect((await mkvChapters(read(bytes))).map((c) => c.name)).toEqual(["Default"]);
  });
  it("gives none without Chapters and without a SeekHead entry", async () => {
    expect(await mkvChapters(read(mkvWithEditions([])))).toEqual([]);
  });
  it("rejects what isn't Matroska", async () => {
    await expect(mkvChapters(read(new Uint8Array(100)))).rejects.toThrow();
  });
});
