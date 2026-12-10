import { beforeEach, describe, expect, it } from "vitest";
import type { PutioSubtitle } from "../../api/putio";
import { creditsLength, nextUpCardState } from "./nextUp";
import {
  allChoices, audioLabels, bestAudioIndex, bestTrack, bestTrackFor, searchInOrder, spokenStep, stepTitle, subtitleGroups, TIMING_STEPS, timingLabel, cachedSubtitle, cacheSubtitle, decodeCueText, groupTracks, normalizeLanguage,
  parseSubtitles, parseTime, replaceChoices, savedChoice, saveChoice, srtToVtt, toWebVTT, trackLanguageCode, trackTags,
} from "./subtitles";

beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

const SRT = "﻿1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Hello</i> there\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\n{\\an8}Tom & Jerry <b>2</b>\r\nSecond line\r\n\r\n3\r\nbroken --> nope\r\nskip me\r\n";

describe("parsing", () => {
  it("reads SRT times with commas, VTT times without hours, and cue settings", () => {
    expect(parseTime("01:02:03,456")).toBeCloseTo(3723.456);
    expect(parseTime("02:03.5 align:start")).toBeCloseTo(123.5);
    expect(parseTime("abc")).toBeUndefined();
  });

  it("reads SRT into clean cues and skips broken blocks", () => {
    expect(parseSubtitles(SRT)).toEqual([
      { start: 1, end: 3.5, text: "Hello there" },
      { start: 4, end: 5, text: "Tom & Jerry 2\nSecond line" },
    ]);
  });

  it("reads WebVTT with a header, ids and escapes", () => {
    const vtt = "WEBVTT\n\nNOTE made by hand\n\nintro\n00:01.000 --> 00:02.000 line:90%\nA &lt;b&gt; &amp; c\n";
    expect(parseSubtitles(vtt)).toEqual([{ start: 1, end: 2, text: "A <b> & c" }]);
  });

  it("turns SRT into WebVTT that reads back the same, with the timing shift", () => {
    const vtt = srtToVtt(SRT);
    expect(vtt.startsWith("WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nHello there")).toBe(true);
    expect(vtt).toContain("Tom &amp; Jerry 2\nSecond line");
    expect(parseSubtitles(vtt)).toEqual(parseSubtitles(SRT));
    const later = toWebVTT(parseSubtitles(SRT), 1.5);
    expect(parseSubtitles(later)[0]).toEqual({ start: 2.5, end: 5, text: "Hello there" });
    // Shifted before the start: cues that end before 0 go, the rest start at 0.
    expect(parseSubtitles(toWebVTT(parseSubtitles(SRT), -4))).toEqual([{ start: 0, end: 1, text: "Tom & Jerry 2\nSecond line" }]);
  });

  it("decodes what the overlay gets from a cue", () => {
    expect(decodeCueText("<i>Hi</i> &amp; bye")).toBe("Hi & bye");
  });
});

describe("put.io tracks", () => {
  const tracks: PutioSubtitle[] = [
    { key: "a", language: "English", language_code: "eng", name: "English", source: "mkv" },
    { key: "b", language: "English", language_code: "eng", name: "English", source: "mkv" },
    { key: "c", language: "English", language_code: "eng", name: "English (Forced)", source: "mkv" },
    { key: "d", language: "Undetermined", language_code: "und", name: "Undetermined", source: "mkv" },
    { key: "e", language: "English", language_code: "eng", name: "Show.S01E01.1080p.en.srt", source: "folder" },
    { key: "f", language: "English", language_code: "eng", name: "Show.S01E01.WEB.x264-GROUP", source: "opensubtitles" },
  ];

  it("groups by origin and tells identical tracks apart", () => {
    const groups = groupTracks(tracks);
    expect(groups.map((g) => g.title)).toEqual(["In the video file", "Files next to the video", "Found by put.io"]);
    const inside = groups[0].rows.map((r) => [r.title, r.detail, r.tags]);
    expect(inside).toEqual([
      ["English", "Track 1", []],
      ["English", "Track 2", []],
      ["English", "English (Forced)", ["Forced"]],
      ["Unknown language", "", []],
    ]);
    expect(groups[1].rows[0].detail).toBe("Show.S01E01.1080p.en.srt");
    expect(groups[2].rows[0].detail).toBe("Show.S01E01.WEB.x264-GROUP");
  });

  it("picks the preferred language inside the file first, never a forced track over a full one", () => {
    expect(bestTrack(tracks, "en")?.key).toBe("a");
    expect(bestTrack(tracks.filter((t) => t.key === "c" || t.key === "e"), "en")?.key).toBe("e");
    expect(bestTrack(tracks, "fr")).toBeUndefined();
    expect(bestTrack([{ key: "x", language: "French" }], "fr")?.key).toBe("x");
  });

  it("spots SDH and forced tracks by name", () => {
    expect(trackTags("Movie.2020.en.hi.srt")).toEqual(["SDH"]);
    expect(trackTags("English SDH")).toEqual(["SDH"]);
    expect(trackTags("Forced")).toEqual(["Forced"]);
    expect(trackTags("English")).toEqual([]);
  });
});

describe("languages and audio", () => {
  it("normalizes 2- and 3-letter tags", () => {
    expect(["eng", "en-US", "pt_BR", "pob", "ger", "und", ""].map(normalizeLanguage)).toEqual(["en", "en", "pt", "pt", "de", "", ""]);
  });

  it("finds the preferred audio track", () => {
    expect(bestAudioIndex(["jpn", "eng"], "en")).toBe(1);
    expect(bestAudioIndex(["jpn", "eng"], null)).toBeUndefined();
    expect(bestAudioIndex([undefined, "jpn"], "fr")).toBeUndefined();
  });

  it("names audio tracks so each is distinct", () => {
    expect(audioLabels([
      { name: "English", lang: "en", channels: "6" },
      { name: "Commentary", lang: "en", channels: "2" },
      { name: "audio 1", lang: "ja" },
      { name: "audio 2", lang: "ja" },
      { name: "", lang: "" },
    ])).toEqual(["English · 5.1", "English · Commentary · Stereo", "Japanese (1)", "Japanese (2)", "Track 5"]);
  });
});

describe("remembering", () => {
  it("keeps the pick per file and downloaded files", () => {
    expect(savedChoice(7)).toBeUndefined();
    saveChoice(7, { source: "putio", key: "a", label: "English", language: "en", offset: 0.5 });
    expect(savedChoice(7)).toMatchObject({ source: "putio", key: "a", offset: 0.5 });
    cacheSubtitle(42, "text");
    expect(cachedSubtitle(42)).toBe("text");
    for (let i = 0; i < 30; i++) cacheSubtitle(100 + i, "x");
    expect(cachedSubtitle(42)).toBeNull();
    expect(cachedSubtitle(129)).toBe("x");
  });
});

describe("next episode timing", () => {
  it("assumes credits of 2.5% of the running time, 20 to 60 seconds", () => {
    expect(creditsLength(1320)).toBe(33);
    expect(creditsLength(600)).toBe(20);
    expect(creditsLength(4000)).toBe(60);
    expect(creditsLength(Number.NaN)).toBe(0);
  });

  it("shows the card in the credits and at the end, and hides it after Watch Credits until the end", () => {
    expect(nextUpCardState(1200, 1320, false, false)).toBe("hidden");
    expect(nextUpCardState(1290, 1320, false, false)).toBe("credits");
    expect(nextUpCardState(1290, 1320, false, true)).toBe("hidden");
    expect(nextUpCardState(1319, 1320, false, true)).toBe("end");
    expect(nextUpCardState(100, 1320, true, false)).toBe("end");
    expect(nextUpCardState(0, 0, false, false)).toBe("hidden");
  });
});

describe("every pick at once (profiles)", () => {
  it("lists the picks per file and replaces them all", () => {
    saveChoice(42, { source: "off" });
    saveChoice(7, { source: "putio", key: "k1", label: "English", language: "en", offset: 0 });
    expect(allChoices()).toEqual({ 42: { source: "off" }, 7: { source: "putio", key: "k1", label: "English", language: "en", offset: 0 } });
    replaceChoices({ 9: { source: "opensubtitles", fileID: 5, label: "Heat.srt", language: "fr", offset: 1.5 } });
    expect(savedChoice(42)).toBeUndefined();
    expect(savedChoice(9)).toEqual({ source: "opensubtitles", fileID: 5, label: "Heat.srt", language: "fr", offset: 1.5 });
    replaceChoices({});
    expect(allChoices()).toEqual({});
  });
});

const t = (key: string, language_code?: string, source?: string, name?: string, language?: string): PutioSubtitle => ({ key, language_code, source, name, language } as PutioSubtitle);

describe("several languages", () => {
  it("picks a track in the first language that has any", () => {
    const tracks = [t("de1", "de", "mkv"), t("en1", "en", "opensubtitles")];
    expect(bestTrackFor(tracks, ["fr", "en", "de"])?.key).toBe("en1");
    expect(bestTrackFor(tracks, ["fr"])).toBeUndefined();
    expect(bestTrackFor(tracks, [])).toBeUndefined();
  });
});

describe("groups by language", () => {
  it("preferred first in order, the rest by name, Other last; origins named", () => {
    const groups = subtitleGroups([t("a", "de", "mkv"), t("b", "en", "mkv"), t("c", "fr"), t("d", "en"), t("e")], ["fr", "en"]);
    expect(groups.map((g) => g.name)).toEqual(["French", "English", "German", "Other"]);
    expect(groups[1].rows.map((r) => r.origin)).toEqual(["In the File", "put.io"]);
  });
  it("the origin line names the source", () => {
    const groups = subtitleGroups([{ key: "a", language_code: "en", source: "folder" }, { key: "b", language_code: "en", source: "embedded" }], ["en"], "Living Room");
    expect(groups[0]!.rows.map((r) => r.origin)).toEqual(["In the File", "Living Room"]);
  });
});

describe("timing", () => {
  it("labels and steps", () => {
    expect(timingLabel(0)).toBe("In sync");
    expect(timingLabel(0.04)).toBe("In sync");
    expect(timingLabel(0.5)).toBe("+0.5 s");
    expect(timingLabel(-10)).toBe("−10.0 s");
    expect(TIMING_STEPS.map(stepTitle)).toEqual(["−5 s", "−1 s", "−0.5 s", "+0.5 s", "+1 s", "+5 s"]);
    expect(spokenStep(-1)).toBe("Show subtitles 1 second earlier");
    expect(spokenStep(0.5)).toBe("Show subtitles 0.5 seconds later");
  });
});

describe("OpenSubtitles in order", () => {
  it("stops at the first language with results", async () => {
    const asked: string[] = [];
    const found = await searchInOrder(["fr", "en", "de"], async (l) => { asked.push(l); return l === "en" ? [1, 2] : []; });
    expect(found).toEqual({ language: "en", results: [1, 2] });
    expect(asked).toEqual(["fr", "en"]);
  });
  it("none anywhere", async () => {
    expect(await searchInOrder([], async () => [1])).toEqual({ results: [] });
  });
});

describe("trackLanguageCode", () => {
  const track = (language_code?: string, language?: string) => ({ key: "k", name: "x.srt", language_code, language, source: "folder" }) as unknown as PutioSubtitle;
  it("reduces regional and three-letter codes to the base language", () => {
    expect(trackLanguageCode(track("pt-BR"))).toBe("pt");
    expect(trackLanguageCode(track("pt_br"))).toBe("pt");
    expect(trackLanguageCode(track("zh"))).toBe("zh");
    expect(trackLanguageCode(track("zh-TW"))).toBe("zh");
    expect(trackLanguageCode(track("eng"))).toBe("en");
  });
  it("finds the code of a track that has only a language name", () => {
    expect(trackLanguageCode(track(undefined, "English"))).toBe("en");
    expect(trackLanguageCode(track("", "  german "))).toBe("de");
    expect(trackLanguageCode(track(undefined, "Portuguese (Brazil)"))).toBe("pt");
    expect(trackLanguageCode(track(undefined, "Portuguese"))).toBe("pt");
    expect(trackLanguageCode(track(undefined, "Chinese (Simplified)"))).toBe("zh");
    expect(trackLanguageCode(track(undefined, "Chinese (Traditional)"))).toBe("zh");
  });
  it("is undefined when there is no code and no known name", () => {
    expect(trackLanguageCode(track(undefined, "Klingon"))).toBeUndefined();
    expect(trackLanguageCode(track())).toBeUndefined();
  });
});
