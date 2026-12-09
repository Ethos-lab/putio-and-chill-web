import { describe, expect, it } from "vitest";
import { decodeSourcesFile } from "../api/sources/recipes/sourcesFile";
import { lineUnder, NO_FILE_TEXT, problemText, readAgo, sourcesSummary } from "./searchSourcesView";

const MIN = 60_000;
const recipe = (id: string) => ({ id, name: id, type: "json", request: { url: "https://x.example/s" }, fields: { name: "n", infoHash: "h" } });
const file = (count: number) => decodeSourcesFile(JSON.stringify({ version: 1, sources: Array.from({ length: count }, (_, i) => recipe(`s${i}`)) }));

describe("Search Sources page text", () => {
  it("says how long ago the file was read", () => {
    const now = 1_000 * MIN;
    expect(readAgo(now - 20_000, now)).toBe("just now");
    expect(readAgo(now - MIN, now)).toBe("1 min ago");
    expect(readAgo(now - 2 * MIN, now)).toBe("2 min ago");
    expect(readAgo(now - 59 * MIN, now)).toBe("59 min ago");
    expect(readAgo(now - 60 * MIN, now)).toBe("1 h ago");
    expect(readAgo(now - 23 * 60 * MIN, now)).toBe("23 h ago");
    expect(readAgo(now - 24 * 60 * MIN, now)).toBe("1 day ago");
    expect(readAgo(now - 72 * 60 * MIN, now)).toBe("3 days ago");
    expect(readAgo(0, now)).toBe("never");
  });

  it("sums up a loaded file", () => {
    const now = 1_000 * MIN;
    expect(sourcesSummary({ state: "loaded", file: file(6), version: "1:x", readAt: now - 2 * MIN }, now)).toBe("6 sources from search-sources.json · read 2 min ago");
    expect(sourcesSummary({ state: "loaded", file: file(1), version: "1:x", readAt: now }, now)).toBe("1 source from search-sources.json · read just now");
  });

  it("gives a line, and a bad recipe with its id", () => {
    expect(lineUnder("Unknown key “x”.", 12)).toBe("Line 12 of search-sources.json");
    expect(lineUnder("Unknown key “x”.", undefined)).toBeUndefined();
    // Named once: a message that already gives the line gets no second one.
    expect(lineUnder("search-sources.json isn't valid JSON (line 3).", 3)).toBeUndefined();
    expect(problemText({ sourceID: "mine", message: "“url” must be an https:// address.", line: 4 })).toBe("mine: “url” must be an https:// address. (line 4)");
    expect(problemText({ message: "A source has no id." })).toBe("A source has no id.");
  });

  it("explains where the file goes", () => {
    expect(NO_FILE_TEXT).toBe("Search sources come from a file named search-sources.json in the top folder of your put.io (Your Files, not inside a folder). The Putio & Chill app on iPhone, iPad, Mac and Apple TV reads the same file. Upload it on put.io's website, then tap Reload.");
  });
});
