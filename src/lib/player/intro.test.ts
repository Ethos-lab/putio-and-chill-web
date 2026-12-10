// intro.test.ts
import { describe, expect, it } from "vitest";
import { chapterIntroRange, introRange, isIntroName, isPlausibleIntro } from "./intro";

const m = (name: string, start: number, duration: number) => ({ name, start, duration });

describe("intro names", () => {
  it.each(["Intro", "OP", "Opening", "Opening Credits", "Opening Titles", "Opening Theme", "Opening Sequence", "Title Sequence",
    "Main Titles", "01 - Intro", "INTRO"])("%s is an intro", (n) => { expect(isIntroName(n)).toBe(true); });
  it.each(["Recap", "Previously on", "Cold Open / Intro", "Opening Scene", "Ending", "Outro", "Preview", "End Credits",
    "Intro Credits Scene", "Teaser", "Opening Night", "Chapter 1"])("%s isn't", (n) => { expect(isIntroName(n)).toBe(false); });
});

describe("plausible", () => {
  it("5–300 s, from 0 on, over by half the running time", () => {
    expect(isPlausibleIntro(0, 5, 0)).toBe(true);
    expect(isPlausibleIntro(0, 4.9, 0)).toBe(false);
    expect(isPlausibleIntro(10, 310, 0)).toBe(true);
    expect(isPlausibleIntro(10, 311, 0)).toBe(false);
    expect(isPlausibleIntro(-1, 30, 0)).toBe(false);
    expect(isPlausibleIntro(1000, 1060, 1800)).toBe(false);
    expect(isPlausibleIntro(1000, 1060, 0)).toBe(true);
  });
});

describe("intro range by source", () => {
  it("server, then chapter, then database", () => {
    const chapters = [m("Intro", 20, 60)];
    expect(introRange({ server: { start: 10, end: 70 }, chapters, database: { start: 30, end: 90 }, duration: 2600 })).toEqual({ start: 10, end: 70, source: "server" });
    expect(introRange({ server: { start: 0, end: 2 }, chapters, database: { start: 30, end: 90 }, duration: 2600 })).toEqual({ start: 20, end: 80, source: "chapter" });
    expect(introRange({ chapters: [], database: { start: 30, end: 90 }, duration: 2600 })).toEqual({ start: 30, end: 90, source: "database" });
    expect(introRange({ chapters: [], duration: 2600 })).toBeUndefined();
  });
  it("a chapter without a length ends at the next one; the last without a length is skipped", () => {
    expect(chapterIntroRange([m("Part 1", 90, 0), m("Intro", 30, 0)], 2600)).toEqual({ start: 30, end: 90, source: "chapter" });
    expect(chapterIntroRange([m("Intro", 30, 0)], 2600)).toBeUndefined();
  });
});
