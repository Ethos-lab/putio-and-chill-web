import { describe, expect, it } from "vitest";
import { deleteMessage, firstFreeIcon, historyLine, profilesValue } from "./editorRules";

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
