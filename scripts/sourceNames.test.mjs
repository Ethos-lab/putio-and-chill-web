import { describe, expect, it } from "vitest";
import { sourceNamesIn, withoutHashedAssets } from "./sourceNames.mjs";

describe("sourceNamesIn", () => {
  it("ignores a name spelled by chance in a hashed asset name", () => {
    expect(sourceNamesIn('<script type="module" src="/assets/index-DmeztVRW.js"></script>')).toEqual([]);
    expect(sourceNamesIn('import("./Settings-aPiBaY12.js");')).toEqual([]);
    expect(sourceNamesIn('<link rel="stylesheet" href="/assets/index-KNAbEn_9.css">')).toEqual([]);
    expect(withoutHashedAssets("a index-DmeztVRW.js b")).toBe("a index.js b");
  });

  it("strips only the hash suffix: a real name in front of an 8-character word still matches", () => {
    expect(sourceNamesIn('import "./knaben-provider.js"')).toEqual(["knaben"]);
    expect(sourceNamesIn('fetch("/eztv-listings.json")')).toEqual(["eztv"]);
    expect(sourceNamesIn("index-DmeztVRW.js")).toEqual([]);
  });

  it("still finds real names and hosts, in any case", () => {
    expect(sourceNamesIn('fetch("https://EZTV.re/api")')).toEqual(["eztv"]);
    expect(sourceNamesIn("const host = 'apibay.org';")).toEqual(["apibay"]);
    expect(sourceNamesIn("torrents-csv.com/service")).toEqual(["torrents-csv"]);
    expect(sourceNamesIn('"eztv"')).toEqual(["eztv"]);
    // A name next to an asset reference is still a name.
    expect(sourceNamesIn("eztv index-DmeztVRW.js")).toEqual(["eztv"]);
  });
});
