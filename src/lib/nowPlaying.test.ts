import { describe, expect, it } from "vitest";
import { notePlaying, playingFileID } from "./nowPlaying";

describe("nowPlaying", () => {
  it("knows the open file until its player closes; a newer one isn't cleared by an older close", () => {
    const closeFirst = notePlaying(1);
    expect(playingFileID()).toBe(1);
    const closeSecond = notePlaying(2);
    closeFirst();
    expect(playingFileID()).toBe(2);
    closeSecond();
    expect(playingFileID()).toBeUndefined();
  });
});
