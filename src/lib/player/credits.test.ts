import { describe, expect, it } from "vitest";
import { chapterCreditsStart, creditsSample, creditsStart, isCreditsName, watchedFrom } from "./credits";

const m = (name: string, start: number, duration: number) => ({ name, start, duration });
const marks = (rows: [string, number, number][]) => rows.map(([name, start, duration]) => m(name, start, duration));
/** Six uneven chapters over 3000 s; the last starts at 90% and lasts 4 minutes. */
const uneven = marks([["Chapter 1", 0, 300], ["Chapter 2", 300, 700], ["Chapter 3", 1000, 500], ["Chapter 4", 1500, 900], ["Chapter 5", 2400, 300], ["Chapter 6", 2700, 300]]);
/** The same, but the last chapter lasts 2.5 minutes (an episode's credits). */
const unevenEpisode = marks([["Chapter 1", 0, 300], ["Chapter 2", 300, 700], ["Chapter 3", 1000, 500], ["Chapter 4", 1500, 900], ["Chapter 5", 2400, 450], ["Chapter 6", 2850, 150]]);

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

describe("chapters (native CreditsTests)", () => {
  it("a post-credits scene is not where the credits start", () => {
    expect(chapterCreditsStart(marks([["Part 1", 0, 2600], ["End Credits", 2600, 300], ["Post-Credits Scene", 2900, 100]]), 3000)).toBe(2600);
    expect(chapterCreditsStart(marks([["Part 1", 0, 2900], ["Mid-credits scene", 2900, 100]]), 3000)).toBeUndefined();
  });
  it("chapters in any order", () => {
    expect(chapterCreditsStart([...uneven].reverse(), 3000)).toBe(2700);
    const named = marks([["Credits (continued)", 2800, 200], ["Credits", 2650, 150], ["Part 1", 0, 2650]]);
    expect(chapterCreditsStart(named, 3000)).toBe(2650);
  });
  it("only a found start counts towards watched", () => {
    expect(watchedFrom({ seconds: 2700, source: "chapter" })).toBe(2700);
    expect(watchedFrom({ seconds: 2900, source: "estimate" })).toBeUndefined();
  });
  it("a named chapter matches even when evenly spaced", () => {
    expect(chapterCreditsStart(marks([["1", 0, 300], ["2", 300, 300], ["End Credits", 600, 300]]), 900)).toBe(600);
  });
  it("fewer than four chapters do not count", () => {
    expect(chapterCreditsStart(marks([["A", 0, 1000], ["B", 1000, 1700], ["C", 2700, 300]]), 3000)).toBeUndefined();
  });
  it("a long or early last chapter does not count", () => {
    const early = marks([["A", 0, 300], ["B", 300, 900], ["C", 1200, 700], ["D", 1900, 600], ["E", 2500, 500]]);
    expect(chapterCreditsStart(early, 3000)).toBeUndefined();
    const long = marks([["A", 0, 300], ["B", 300, 900], ["C", 1200, 600], ["D", 1800, 500], ["E", 2300, 700]]);
    expect(chapterCreditsStart(long, 3000)).toBeUndefined();
  });
  it("a chapter beats learned timing", () => {
    expect(creditsStart(3000, { chapters: unevenEpisode, learnedLength: 75, isEpisode: true })).toEqual({ seconds: 2850, source: "chapter" });
  });
  it("an episode's named credits chapter still counts, however long", () => {
    expect(chapterCreditsStart(marks([["Part 1", 0, 2268], ["End Credits", 2268, 252]]), 2520, true)).toBe(2268);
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
