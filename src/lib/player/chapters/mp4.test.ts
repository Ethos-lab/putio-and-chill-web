// mp4.test.ts
import { describe, expect, it } from "vitest";
import { mp4Chapters } from "./mp4";
import { rangeReader } from "./rangeReader";
import { mp4WithChapters, servingFetch } from "./sampleFiles";

const URL = "https://dl.example/v.mp4";
const marks = [{ name: "Opening", start: 0 }, { name: "Story", start: 90.5 }, { name: "End Credits", start: 2400 }];

describe("MP4 chapters (Nero chpl)", () => {
  it.each([0, 1] as const)("reads version %d", async (version) => {
    const chapters = await mp4Chapters(rangeReader(URL, servingFetch(URL, mp4WithChapters(marks, { version }))));
    expect(chapters).toEqual([{ name: "Opening", start: 0 }, { name: "Story", start: 90.5 }, { name: "End Credits", start: 2400 }]);
  });
  it("skips a large mdat by its 64-bit size without reading it", async () => {
    const fetch = servingFetch(URL, mp4WithChapters(marks, { largeMdat: true, mdatBytes: 300_000 }));
    expect(await mp4Chapters(rangeReader(URL, fetch))).toHaveLength(3);
    expect(fetch.requests.every((r) => { const [a, b] = r.slice(6).split("-").map(Number); return b - a < 1_048_576; })).toBe(true);
  });
  it("gives none without a chpl box", async () => {
    const bytes = mp4WithChapters([]);
    expect(await mp4Chapters(rangeReader(URL, servingFetch(URL, bytes)))).toEqual([]);
  });
});
