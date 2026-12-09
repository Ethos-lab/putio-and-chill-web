import { describe, expect, it } from "vitest";
import { deleteMessage, firstFreeIcon, historyLine, kidsChanged, kidsChoice, monthNames, profilesValue, startBirth } from "./editorRules";

describe("deleteMessage", () => {
  it("says the history and lists go everywhere; a Kids profile also says what happens to the PIN", () => {
    expect(deleteMessage({ isKids: false, otherKids: false })).toBe("Their watch history and lists will be gone from every device.");
    expect(deleteMessage({ isKids: false, otherKids: true })).toBe("Their watch history and lists will be gone from every device.");
    expect(deleteMessage({ isKids: true, otherKids: true }))
      .toBe("Their watch history and lists will be gone from every device. The PIN is reset: set a new one for the other Kids profiles.");
    expect(deleteMessage({ isKids: true, otherKids: false }))
      .toBe("Their watch history and lists will be gone from every device. The PIN is reset: the next Kids profile asks for a new one.");
  });
});

describe("historyLine", () => {
  it("names the main profile the history would otherwise go to", () => {
    expect(historyLine("amir")).toBe("Continue Watching, watched marks and My List from this browser go to this profile instead of amir.");
  });
});

describe("profilesValue", () => {
  it("counts the profiles", () => {
    expect(profilesValue(1)).toBe("1 profile");
    expect(profilesValue(3)).toBe("3 profiles");
  });
});

describe("firstFreeIcon", () => {
  it("is the first icon nobody has yet, else popcorn", () => {
    expect(firstFreeIcon([])).toBe("popcorn");
    expect(firstFreeIcon(["popcorn", "film", "unknown"])).toBe("clapper");
    expect(firstFreeIcon(["popcorn", "film", "clapper", "masks", "tv", "game", "crown", "star", "flame", "moon", "paw", "headphones"])).toBe("popcorn");
  });
});

describe("the Kids section", () => {
  const now = new Date(2026, 11, 9).getTime();
  const kid = (kids?: { birthYear: number; birthMonth: number }, unreadKids?: unknown) => ({ isMain: false, kids, unreadKids });

  it("starts on the profile's birth month and year, else this month eight years ago", () => {
    expect(startBirth(kid({ birthYear: 2018, birthMonth: 6 }), now)).toEqual({ month: 6, year: 2018 });
    expect(startBirth(undefined, now)).toEqual({ month: 12, year: 2018 });
    // A year no longer offered (over 17 years ago) starts on the default.
    expect(startBirth(kid({ birthYear: 2001, birthMonth: 3 }), now)).toEqual({ month: 12, year: 2018 });
  });

  it("kidsChoice: the entry as saved; none when off or for the main profile", () => {
    expect(kidsChoice({ isKids: true, month: 6, year: 2018, isMain: false })).toEqual({ birthYear: 2018, birthMonth: 6 });
    expect(kidsChoice({ isKids: false, month: 6, year: 2018, isMain: false })).toBeUndefined();
    expect(kidsChoice({ isKids: true, month: 6, year: 2018, isMain: true })).toBeUndefined();
  });

  it("kidsChanged: a new Kids profile, the switch flipped, or the birth changed; an unreadable entry stays as it is", () => {
    expect(kidsChanged(undefined, { isKids: true, month: 6, year: 2018 }, now)).toBe(true);
    expect(kidsChanged(undefined, { isKids: false, month: 6, year: 2018 }, now)).toBe(false);
    const nika = kid({ birthYear: 2018, birthMonth: 6 });
    expect(kidsChanged(nika, { isKids: true, month: 6, year: 2018 }, now)).toBe(false);
    expect(kidsChanged(nika, { isKids: true, month: 7, year: 2018 }, now)).toBe(true);
    expect(kidsChanged(nika, { isKids: false, month: 6, year: 2018 }, now)).toBe(true);
    const unread = kid(undefined, { birthYear: "?" });
    expect(kidsChanged(unread, { isKids: true, month: 12, year: 2018 }, now)).toBe(false);
    expect(kidsChanged(kid(), { isKids: true, month: 12, year: 2018 }, now)).toBe(true);
  });

  it("month names from the browser's language", () => {
    const names = monthNames("en-US");
    expect(names).toHaveLength(12);
    expect(names[0]).toBe("January");
    expect(names[11]).toBe("December");
  });
});
