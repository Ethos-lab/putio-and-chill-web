import { describe, expect, it } from "vitest";
import { parseReleaseName } from "./releaseName";
import { qualityIssues } from "./releaseQuality";

const issues = (name: string, gb?: number) => qualityIssues({ name, parsed: parseReleaseName(name), sizeBytes: gb === undefined ? undefined : gb * 1_000_000_000 });

// The iPhone app's ReleaseQualityTests, so both apps mark the same versions.
describe("qualityIssues", () => {
  it.each([
    "Club.Kid.2026.1080p.HDCAM.x264-ABC", "Club Kid 2026 CAM x264", "Club.Kid.2026.HQ.CAM.1080p", "Club Kid (2026) 1080p CAMRip",
    "Club.Kid.2026.1080p.TS.x264-ABC", "Club.Kid.2026.HDTS.1080p", "Club Kid 2026 TELESYNC", "Club_Kid_2026_V2_HD-TS_x264",
    "Club.Kid.2026.HDCAM.1080p.WEB-DL.x264", "Club Kid 2026 Hindi PreDVD Rip 720p", "Club.Kid.CAM.x264",
  ])("a cinema recording: %s", (name) => {
    expect(issues(name)).toEqual(["camera"]);
    expect(parseReleaseName(name)).toMatchObject({ source: "CAM", title: "Club Kid" });
  });

  it.each([
    "Club.Kid.2026.DVDSCR.x264-ABC", "Club Kid 2026 1080p SCREENER", "Club.Kid.2026.HDTC.1080p", "Club.Kid.2026.TELECINE.x264",
    "Club.Kid.1996.VHSRip", "Club.Kid.2026.R5.XviD",
  ])("an early copy: %s", (name) => { expect(issues(name)).toEqual(["lowPicture"]); });

  it.each([
    "Club.Kid.2026.1080p.WEBRip.LiNE.x264", "Club.Kid.2026.1080p.HDRip.LINE.AUDIO", "Club.Kid.2026.German.MD.1080p.WEB.x264-ABC",
    "Club Kid 2026 1080p WEB Mic Dubbed", "Club.Kid.2026.German.LD.720p.BluRay",
  ])("poor sound: %s", (name) => { expect(issues(name)).toEqual(["lowSound"]); });

  // Titles, groups and ordinary tags that only look like those words.
  it.each([
    "Cam.2018.1080p.NF.WEB-DL.DDP5.1.x264-NTG", "Walk.the.Line.2005.1080p.BluRay.x264", "The.Thin.Red.Line.1998.720p.BluRay",
    "Club.Kid.2026.1080p.WEB.H264-CAM", "Club.Kid.2026.1080p.BluRay.DTS.x264-TS", "V.H.S.2012.1080p.BluRay.x264", "VHS.2012.1080p.BluRay",
    "Camp.Rock.2008.1080p.WEB", "Severance.S02E04.1080p.WEB.H264-NTb", "Club.Kid.2026.1080p.WEB-DL.DDP5.1.H.264",
    "Finish.Line.S01E02.1080p.WEB", "Screener.S01E01.720p.WEB",
  ])("nothing wrong: %s", (name) => { expect(issues(name)).toEqual([]); });

  it("marks films far too small for their resolution, never episodes", () => {
    expect(issues("Club.Kid.2026.1080p.WEB.x264", 0.6)).toEqual(["lowPicture"]);
    expect(issues("Club.Kid.2026.2160p.WEB.x265", 1.2)).toEqual(["lowPicture"]);
    expect(issues("Club.Kid.2026.720p.WEB.x264", 0.3)).toEqual(["lowPicture"]);
    expect(issues("Club Kid (2026) [1080p] [WEB] [ABC]", 1.6)).toEqual([]);
    expect(issues("Club.Kid.2026.1080p.WEB.x265", 0.7)).toEqual([]);
    expect(issues("Club Kid (2026) [720p] [WEB]", 0.8)).toEqual([]);
    expect(issues("Severance.S02E04.1080p.WEB.x265", 0.2)).toEqual([]);
  });
});
