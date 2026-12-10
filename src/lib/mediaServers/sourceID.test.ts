import { describe, expect, it } from "vitest";
import { folderItemKey, isPutioID, jellyfinItemKey, nativeSourceID, plexItemKey, webdavItemKey, webIDOf } from "./sourceID";

// Computed with native's SourceID.stable (chill-ipad, AMDBKit/MediaServers/SourceID.swift).
const VECTORS: [string, bigint, number][] = [
  ["jf:server-1:item-1", -3752880144382101901n, -1832461007999074],
  ["px:machine-1:501", -5227074416886181674n, -2552282430120206],
  ["dav:dav-1:/Movies/Sintel (2010)/Sintel (2010).mp4", -4068614987255442703n, -1986628411745822],
  ["dir:folder-1:Shows/Flash Gordon/Season 01/E01.mkv", -6531913534254766772n, -3189410905397836],
  // A native id in the safe-integer range (about 1 in 1000): still shifted.
  ["jf:server-1:item-436", -852466026382952n, -416243176945],
];

describe("source ids", () => {
  it.each(VECTORS)("%s is native's id", async (key, native, web) => {
    expect(await nativeSourceID(key)).toBe(native);
    expect(webIDOf(native)).toBe(web);
  });
  it("web ids are negative safe integers and never 0", () => {
    for (const n of [-(1n << 63n) + 1n, -1n, -2048n, -2049n, -3752880144382101901n]) {
      const id = webIDOf(n);
      expect(Number.isSafeInteger(id)).toBe(true);
      expect(id).toBeLessThan(0);
      expect(isPutioID(id)).toBe(false);
    }
    expect(isPutioID(0)).toBe(true);
  });
  it("keys", () => {
    expect(jellyfinItemKey("s", "i")).toBe("jf:s:i");
    expect(plexItemKey("m", "5")).toBe("px:m:5");
    expect(webdavItemKey("d", "/a b.mp4")).toBe("dav:d:/a b.mp4");
    // NFD "é" (e + U+0301) becomes NFC.
    expect(folderItemKey("f", "Ame\u0301lie.mkv")).toBe("dir:f:Am\u00e9lie.mkv");
  });
});
