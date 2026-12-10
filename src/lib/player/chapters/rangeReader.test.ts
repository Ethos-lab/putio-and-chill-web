// rangeReader.test.ts
import { describe, expect, it } from "vitest";
import { RangeRefused, rangeReader } from "./rangeReader";
import { servingFetch } from "./sampleFiles";

describe("rangeReader", () => {
  it("reads the bytes asked for", async () => {
    const read = rangeReader("u", servingFetch("u", Uint8Array.from([0, 1, 2, 3, 4, 5])));
    expect([...(await read(2, 3))]).toEqual([2, 3, 4]);
  });
  it("refuses a host that ignores Range", async () => {
    await expect(rangeReader("u", servingFetch("u", new Uint8Array(10), { ignoreRange: true }))(0, 4)).rejects.toBeInstanceOf(RangeRefused);
  });
  it("refuses an error status", async () => {
    await expect(rangeReader("u", servingFetch("other", new Uint8Array(10)))(0, 4)).rejects.toBeInstanceOf(RangeRefused);
  });
});
