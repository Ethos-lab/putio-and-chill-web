import { describe, expect, it } from "vitest";
import type { PlaybackReport } from "../mediaServers/types";
import { PlayReporter } from "./playSource";
import { reportSave } from "./sourceReports";

const reporter = (main = true) => {
  const sent: PlaybackReport[] = [];
  return { sent, r: new PlayReporter({ report: async (e) => { sent.push(e); }, enabled: () => main }) };
};
const at = (position: number, o: Partial<Parameters<typeof reportSave>[1]> = {}) => ({ position, watched: false, paused: false, closing: false, peek: false, ...o });

describe("what a save tells a media server (native PlaybackSession)", () => {
  it("progress with each save, paused or not", () => {
    const { sent, r } = reporter();
    r.playing(0);
    reportSave(r, at(10));
    reportSave(r, at(20, { paused: true }));
    expect(sent).toEqual([{ type: "started", seconds: 0 }, { type: "progress", seconds: 10, paused: false }, { type: "progress", seconds: 20, paused: true }]);
  });
  it("a save at the watched point: played, once, and no progress", () => {
    const { sent, r } = reporter();
    r.playing(0);
    reportSave(r, at(1300, { watched: true }));
    reportSave(r, at(1310, { watched: true }));
    expect(sent).toEqual([{ type: "started", seconds: 0 }, { type: "played" }]);
  });
  it("a close: stopped where it is", () => {
    const { sent, r } = reporter();
    r.playing(100);
    reportSave(r, at(600, { closing: true }));
    expect(sent).toEqual([{ type: "started", seconds: 100 }, { type: "stopped", seconds: 600 }]);
  });
  it("a close past the watched point: played, then stopped at 0", () => {
    const { sent, r } = reporter();
    r.playing(0);
    reportSave(r, at(1350, { watched: true, closing: true }));
    expect(sent).toEqual([{ type: "started", seconds: 0 }, { type: "played" }, { type: "stopped", seconds: 0 }]);
  });
  it("a short rewatch of a watched video: nothing, and stopped at 0 on the close", () => {
    const { sent, r } = reporter();
    r.playing(0);
    reportSave(r, at(12, { peek: true }));
    reportSave(r, at(14, { peek: true, closing: true }));
    expect(sent).toEqual([{ type: "started", seconds: 0 }, { type: "stopped", seconds: 0 }]);
  });
  it("a peek closed before it ever started: nothing at all (native stop(at:))", () => {
    const { sent, r } = reporter();
    reportSave(r, at(5, { peek: true, closing: true }));
    expect(sent).toEqual([]);
  });
  it("a save before playing: started at the resume point, as native", () => {
    const { sent, r } = reporter();
    r.startsAt(600);
    reportSave(r, at(612, { paused: true }));
    expect(sent).toEqual([{ type: "started", seconds: 600 }, { type: "progress", seconds: 612, paused: true }]);
  });
  it("nothing after the close; nothing at all for another profile", () => {
    const { sent, r } = reporter();
    r.playing(0);
    reportSave(r, at(30, { closing: true }));
    reportSave(r, at(40));
    expect(sent).toHaveLength(2);
    const other = reporter(false);
    other.r.playing(0);
    reportSave(other.r, at(30));
    reportSave(other.r, at(1300, { watched: true, closing: true }));
    expect(other.sent).toEqual([]);
  });
});
