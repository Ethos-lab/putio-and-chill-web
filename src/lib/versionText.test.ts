import { describe, expect, it } from "vitest";
import type { Release, ReleaseQuery } from "../api/sources/types";
import { parseReleaseName } from "./releaseName";
import { poorLast, seedersLevel, shownVersions, versionGroups, versionText } from "./versionText";

const movie: ReleaseQuery = { kind: "movie", title: "Club Kid", year: 2026 };
const headline = (name: string, query: ReleaseQuery, showsResolution = false) => versionText({ name }, query, showsResolution).headline;
const release = (name: string): Release => ({ name, link: name, sources: ["a"], parsed: parseReleaseName(name) });

// The iPhone app's VersionTextTests, so both apps say the same.
describe("versionText", () => {
  it.each([
    ["Club Kid (2026) [1080p] [WEB] [ABC]", "Web", "ABC"],
    ["Club.Kid.2026.1080p.WEBRip.10Bit.DDP5.1.x265-NeoNoir", "Web Rip", "H.265 · Dolby Digital+ · NeoNoir"],
    ["Club Kid 2026 1080p AMZN WEB-DL DDP5.1 H264-CHORTLE", "Web", "H.264 · Dolby Digital+ · CHORTLE"],
    ["Club.Kid.2026.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.Atmos-FLUX", "Blu-ray Remux · HDR · Dolby Vision", "H.265 · Dolby Atmos · FLUX"],
    ["Club.Kid.2026.EXTENDED.1080p.BluRay.x264-SPARKS", "Blu-ray · Extended", "H.264 · SPARKS"],
    ["Club Kid (2026) WEBRip [1080p]", "Web Rip", undefined],
  ])("says %s in words", (name, first, second) => {
    expect(versionText({ name }, movie)).toEqual({ headline: first, detail: second, issues: [] });
  });

  it("warns about a cinema recording", () => {
    expect(versionText({ name: "Club.Kid.2026.1080p.HDCAM.x264-ABC" }, movie, true)).toMatchObject({ headline: "1080p · Cinema Recording", issues: ["camera"] });
  });

  it("shows a name that says nothing as it is", () => { expect(headline("Club Kid 2026", movie)).toBe("Club Kid 2026"); });

  it("names another title, year or episode first", () => {
    expect(headline("Club.Kids.Forever.2026.1080p.WEB.H264-ABC", movie)).toBe("Club Kids Forever (2026)");
    expect(headline("Club.Kid.1999.1080p.WEB.H264-ABC", movie)).toBe("Club Kid (1999)");
    expect(headline("Club.Kid.2025.1080p.WEB.H264-ABC", movie)).toBe("Web");
    expect(headline("Amelie.2001.1080p.BluRay", { kind: "movie", title: "Amélie", year: 2001 })).toBe("Blu-ray");
    const episode: ReleaseQuery = { kind: "episode", title: "Grey's Anatomy", season: 2, episode: 5 };
    expect(headline("Greys.Anatomy.S02E05.1080p.WEB-ABC", episode)).toBe("Web");
    expect(headline("Greys.Anatomy.S02E04-E05.1080p.WEB-ABC", episode)).toBe("Web");
    expect(headline("Greys.Anatomy.S02E06.1080p.WEB-ABC", episode)).toBe("Greys Anatomy · S02E06");
  });

  it("says which seasons a pack holds", () => {
    const season: ReleaseQuery = { kind: "season", title: "Old Show", season: 2 };
    expect(headline("Old.Show.S02.1080p.WEB-ABC", season, true)).toBe("1080p · Web");
    expect(headline("Old.Show.S01-S04.1080p.WEB-ABC", season)).toBe("Web · Seasons 1–4");
  });

  it("always names the title in a search by words", () => {
    expect(versionText({ name: "Club.Kid.2026.1080p.WEB.H264-ABC" }, { kind: "text", text: "club" })).toMatchObject({ headline: "Club Kid (2026)", detail: "Web · H.264 · ABC" });
  });
});

describe("versionGroups", () => {
  it("groups by resolution, the highest first, unknown after them and poor ones last", () => {
    const groups = versionGroups(["A.2026.1080p.HDCAM", "A.2026.720p.WEB", "A.2026", "A.2026.1080p.WEB", "A.2026.2160p.WEB", "A.2026.1080p.BluRay"].map(release));
    expect(groups.map((g) => [g.title, g.releases.map((r) => r.name)])).toEqual([
      ["4K", ["A.2026.2160p.WEB"]], ["1080p", ["A.2026.1080p.WEB", "A.2026.1080p.BluRay"]], ["720p", ["A.2026.720p.WEB"]],
      ["Unknown Quality", ["A.2026"]], ["CAM & Low Quality", ["A.2026.1080p.HDCAM"]],
    ]);
  });

  it("puts poor copies last in a mixed list, keeping the order", () => {
    expect(poorLast(["A.S01.1080p.HDCAM", "A.S01.1080p.WEB", "A.S01.720p.WEB"].map(release)).map((r) => r.name)).toEqual(["A.S01.1080p.WEB", "A.S01.720p.WEB", "A.S01.1080p.HDCAM"]);
  });

  it("shows four at first, and never hides just one", () => {
    const list = (n: number) => Array.from({ length: n }, (_, i) => release(`A.${i}`));
    expect(shownVersions(list(5), false)).toHaveLength(5);
    expect(shownVersions(list(6), false)).toHaveLength(4);
    expect(shownVersions(list(6), true)).toHaveLength(6);
  });

  it("rates seeders", () => { expect([undefined, 9, 10, 50].map(seedersLevel)).toEqual(["poor", "poor", "okay", "good"]); });
});
