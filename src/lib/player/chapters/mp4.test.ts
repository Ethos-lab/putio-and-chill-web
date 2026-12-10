// mp4.test.ts
import { describe, expect, it } from "vitest";
import { mp4Chapters } from "./mp4";
import { OutOfSteps } from "./types";
import { rangeReader } from "./rangeReader";
import { mp4WithChapters, servingFetch } from "./sampleFiles";
import { realChapters, realFaststartMp4Head, realMp4 } from "./realFiles";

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
  const names = (cs: { name: string; start: number }[]) => cs.map(({ name, start }) => ({ name, start }));
  const realStarts = realChapters.map(({ name, start }) => ({ name, start }));
  it("reads real ffmpeg files, moov at the end and at the front", async () => {
    const tail = servingFetch(URL, realMp4());
    expect(names(await mp4Chapters(rangeReader(URL, tail)))).toEqual(realStarts);
    expect(names(await mp4Chapters(rangeReader(URL, servingFetch(URL, realFaststartMp4Head()))))).toEqual(realStarts);
  });
  it("gives up after 32 header reads", async () => {
    const fetch = servingFetch(URL, mp4WithChapters(marks, { leadingBoxes: 40 }));
    await expect(mp4Chapters(rangeReader(URL, fetch))).rejects.toBeInstanceOf(OutOfSteps);
    expect(fetch.requests.length).toBeLessThanOrEqual(32);
    const few = servingFetch(URL, mp4WithChapters(marks, { leadingBoxes: 10 }));
    expect(await mp4Chapters(rangeReader(URL, few))).toHaveLength(3);
  });
  it("finds a udta on the 32nd header read, with chpl as its second box", async () => {
    // ftyp, 26 free boxes, mdat, moov, mvhd, trak, udta: the 32nd read. A 'free' box comes before chpl.
    const bytes = mp4WithChapters(marks, { leadingBoxes: 26, udtaPadding: 10 });
    expect(await mp4Chapters(rangeReader(URL, servingFetch(URL, bytes)))).toHaveLength(3);
    const one = mp4WithChapters(marks, { leadingBoxes: 27, udtaPadding: 10 });
    await expect(mp4Chapters(rangeReader(URL, servingFetch(URL, one)))).rejects.toBeInstanceOf(OutOfSteps);
  });
  it("won't read a udta over 1 MiB", async () => {
    const fetch = servingFetch(URL, mp4WithChapters(marks, { udtaPadding: 1_048_576 + 100 }));
    expect(await mp4Chapters(rangeReader(URL, fetch))).toEqual([]);
    expect(fetch.requests.every((r) => { const [a, b] = r.slice(6).split("-").map(Number); return b - a < 1_048_576; })).toBe(true);
  });

  const be32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
  const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((a, x) => a + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
  const t = (s: string) => new TextEncoder().encode(s);
  const withUdtaBody = (body: Uint8Array) => {
    const udta = cat(be32(8 + body.length), t("udta"), body);
    return cat(cat(be32(16), t("ftyp"), new Uint8Array(8)), be32(8 + udta.length), t("moov"), udta);
  };
  it("doesn't loop on a box whose 64-bit size is 0", async () => {
    const bad = cat(be32(1), t("xxxx"), new Uint8Array(8));
    await expect(mp4Chapters(rangeReader(URL, servingFetch(URL, withUdtaBody(cat(be32(8), t("free"), bad)))))).resolves.toEqual([]);
  });
  it("doesn't loop on tiny 32-bit sizes or a size that doesn't move on", async () => {
    for (const size of [2, 5, 7]) {
      const bad = cat(be32(size), t("xxxx"), new Uint8Array(8));
      await expect(mp4Chapters(rangeReader(URL, servingFetch(URL, withUdtaBody(bad))))).resolves.toEqual([]);
    }
    const small = cat(be32(1), t("xxxx"), cat(be32(0), be32(12)));
    await expect(mp4Chapters(rangeReader(URL, servingFetch(URL, withUdtaBody(small))))).resolves.toEqual([]);
  });
  it("limits the walk through a udta of many small boxes", async () => {
    const free = cat(be32(8), t("free"));
    const body = cat(...Array.from({ length: 5000 }, () => free));
    await expect(mp4Chapters(rangeReader(URL, servingFetch(URL, withUdtaBody(body))))).rejects.toBeInstanceOf(OutOfSteps);
  });
});
