import { describe, expect, it } from "vitest";
import { chapterCreditsStart, creditsSample, creditsStart, isCreditsName, watchedFrom } from "./credits";

const m = (name: string, start: number, duration: number) => ({ name, start, duration });

describe("credits names", () => {
  it.each(["Credits", "End Credits", "Closing credits", "End Titles", "Générique", "Abspann", "Créditos", "Titoli di coda",
    "Aftiteling", "Napisy końcowe", "Титры", "Ending", "The Outro", "Chapter 12: Credits"])("%s is the credits", (n) => {
    expect(isCreditsName(n)).toBe(true);
  });
  it.each(["Opening Credits", "Intro", "Post-Credits Scene", "Mid-credits", "After Credits", "Stinger", "A Happy Ending", "Outro Song", "Part 3"])(
    "%s isn't", (n) => {
      expect(isCreditsName(n)).toBe(false);
    });
});

describe("credits start", () => {
  const D = 2400;
  it("a plausible server marker wins", () => {
    expect(creditsStart(D, { serverStart: 2300, chapters: [m("Credits", 2250, 150)], isEpisode: true })).toEqual({ seconds: 2300, source: "server" });
  });
  it("an implausible marker falls through to the chapter", () => {
    expect(creditsStart(D, { serverStart: 100, chapters: [m("Credits", 2250, 150)], isEpisode: true })).toEqual({ seconds: 2250, source: "chapter" });
  });
  it("a named chapter before half isn't the credits", () => {
    expect(chapterCreditsStart([m("Credits", 600, 60)], D)).toBeUndefined();
  });
  it("a short last chapter among uneven ones", () => {
    const chapters = [m("A", 0, 500), m("B", 500, 900), m("C", 1400, 880), m("D", 2280, 120)];
    expect(chapterCreditsStart(chapters, D, true)).toBe(2280);
    expect(chapterCreditsStart(chapters.slice(1), D, true)).toBeUndefined();
  });
  it("evenly spaced automatic chapters don't count", () => {
    const even = [m("1", 0, 600), m("2", 600, 600), m("3", 1200, 600), m("4", 2280, 120)];
    expect(chapterCreditsStart(even, D, true)).toBeUndefined();
  });
  it("an episode's last chapter over 3 minutes is its last act", () => {
    expect(chapterCreditsStart([m("A", 0, 500), m("B", 500, 900), m("C", 1400, 600), m("D", 2040, 200)], D, true)).toBeUndefined();
  });
  it("learned timing, at most 180 s", () => {
    expect(creditsStart(D, { chapters: [], learnedLength: 70, isEpisode: true })).toEqual({ seconds: 2330, source: "learned" });
    expect(creditsStart(D, { chapters: [], learnedLength: 200, isEpisode: true })?.source).toBe("estimate");
  });
  it("the estimate, which never counts towards watched", () => {
    const start = creditsStart(D, { chapters: [], isEpisode: true });
    expect(start).toEqual({ seconds: 2316, source: "estimate" });
    expect(watchedFrom(start)).toBeUndefined();
    expect(creditsStart(0, { chapters: [], isEpisode: true })).toBeUndefined();
  });
});

describe("what a play teaches", () => {
  const base = { duration: 2400, playStartedAt: 0, pressedNext: false, choseWatchCredits: false, isEpisode: true };
  const est = { seconds: 2316, source: "estimate" as const };
  it("a close before the card teaches", () => {
    expect(creditsSample({ ...base, position: 2290, credits: est })).toBe(2290);
  });
  it("a close within 15 s after the card's start teaches nothing", () => {
    expect(creditsSample({ ...base, position: 2320, credits: est })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2332, credits: est })).toBe(2332);
  });
  it("Next pressed while the card shows teaches nothing; before it, it does", () => {
    expect(creditsSample({ ...base, position: 2320, credits: est, pressedNext: true })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2300, credits: est, pressedNext: true })).toBe(2300);
  });
  it("movies, Watch Credits, chapter starts and a resume-and-close teach nothing", () => {
    expect(creditsSample({ ...base, position: 2290, credits: est, isEpisode: false })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2290, credits: est, choseWatchCredits: true })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2290, credits: { seconds: 2300, source: "chapter" } })).toBeUndefined();
    expect(creditsSample({ ...base, position: 2290, credits: est, playStartedAt: 2287 })).toBeUndefined();
  });
});
