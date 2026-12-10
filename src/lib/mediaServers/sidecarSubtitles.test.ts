import { describe, expect, it } from "vitest";
import { sidecarsOf, sidecarTags } from "./sidecarSubtitles";

const V = "Sintel (2010).mkv";
describe("sidecar subtitles", () => {
  it.each([
    ["Sintel (2010).srt", { forced: false, sdh: false }],
    ["Sintel (2010).en.srt", { language: "en", forced: false, sdh: false }],
    ["sintel (2010).EN.vtt", { language: "EN", forced: false, sdh: false }],
    ["Sintel (2010).eng.forced.srt", { language: "eng", forced: true, sdh: false }],
    ["Sintel (2010).English.SDH.vtt", { language: "en", forced: false, sdh: true }],
    ["Sintel (2010).en.hi.srt", { language: "en", forced: false, sdh: true }],
    ["Sintel (2010).hi.srt", { language: "hi", forced: false, sdh: false }],
    ["Sintel (2010).pt-BR.srt", { language: "pt-BR", forced: false, sdh: false }],
    ["Sintel (2010).farsi.srt", { language: "fa", forced: false, sdh: false }],
    ["Sintel (2010).und.default.srt", { forced: false, sdh: false }],
    ["Sintel (2010).foreign.srt", { forced: true, sdh: false }],
  ])("%s", (name, tags) => { expect(sidecarTags(name, V)).toEqual(tags); });
  it.each(["Sintel (2010) Part 2.srt", "Sintel (2010).Director's Cut.srt", "Sintel (2010).en.fr.srt", ".Sintel (2010).srt", "Sintel (2010).en.ass", "Other.srt"])(
    "%s isn't the video's", (name) => { expect(sidecarTags(name, V)).toBeUndefined(); });
  it("finds them among a folder's names, in order", () => {
    expect(sidecarsOf(V, ["Sintel (2010).mkv", "Sintel (2010).fr.srt", "x.srt", "Sintel (2010).srt"])).toEqual(["Sintel (2010).fr.srt", "Sintel (2010).srt"]);
  });
});
