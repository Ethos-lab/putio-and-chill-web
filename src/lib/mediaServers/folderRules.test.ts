import { describe, expect, it } from "vitest";
import { isSeasonFolder, isVideoName, showFolderName, skipsFile, skipsFolder } from "./folderRules";

describe("folder rules", () => {
  it("videos by extension, any case", () => {
    for (const n of ["a.mp4", "a.M4V", "a.mov", "a.mkv", "a.avi", "a.webm", "a.ts", "a.m2ts", "a.wmv", "a.flv", "a.mpg"]) expect(isVideoName(n)).toBe(true);
    for (const n of ["a.srt", "a.nfo", "a", "a.mp3"]) expect(isVideoName(n)).toBe(false);
  });
  it("skipped folders and files", () => {
    for (const n of [".git", ".Trashes", "@eaDir", "#recycle", "Sample", "Subs", "Screens"]) expect(skipsFolder(n)).toBe(true);
    expect(skipsFolder("Movies")).toBe(false);
    expect(skipsFile("._Movie.mp4")).toBe(true);
    expect(skipsFile("Movie.mp4")).toBe(false);
  });
  it("season folders", () => {
    for (const n of ["Season 01", "S2", "Series 3", "Staffel 1", "Saison 2", "Specials", "season1"]) expect(isSeasonFolder(n)).toBe(true);
    for (const n of ["Seasons", "Flash Gordon", "S", "Season"]) expect(isSeasonFolder(n)).toBe(false);
  });
  it("the show's folder", () => {
    expect(showFolderName("Shows/Flash Gordon/Season 01/E01.mkv")).toBe("Flash Gordon");
    expect(showFolderName("Season 01/E01.mkv")).toBe("Season 01");
    expect(showFolderName("E01.mkv")).toBeUndefined();
  });
});
