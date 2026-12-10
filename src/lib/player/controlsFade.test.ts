import { describe, expect, it } from "vitest";
import { focusHoldAfterBlur, isKeyboardFocus, mayFade, noHolds, pictureTap, type FadeHolds } from "./controlsFade";

describe("controls fade", () => {
  it("fades with nothing holding them, paused or not", () => {
    expect(mayFade(noHolds)).toBe(true);
  });
  it.each(Object.keys(noHolds) as (keyof FadeHolds)[])("%s holds them up", (hold) => {
    expect(mayFade({ ...noHolds, [hold]: true })).toBe(false);
  });
});

describe("a tap on the picture", () => {
  it("a mouse plays or pauses", () => {
    expect(pictureTap("mouse", true)).toBe("togglePlay");
    expect(pictureTap("mouse", false)).toBe("togglePlay");
    expect(pictureTap("", false)).toBe("togglePlay");
  });
  it("touch and pen toggle the controls", () => {
    expect(pictureTap("touch", true)).toBe("hide");
    expect(pictureTap("touch", false)).toBe("show");
    expect(pictureTap("pen", false)).toBe("show");
  });
});

describe("keyboard focus", () => {
  it("follows :focus-visible", () => {
    expect(isKeyboardFocus({ matches: (q) => q === ":focus-visible" })).toBe(true);
    expect(isKeyboardFocus({ matches: () => false })).toBe(false);
  });
  it("counts as keyboard focus when the selector is unsupported", () => {
    expect(isKeyboardFocus({ matches: () => { throw new Error("unsupported"); } })).toBe(true);
  });
});

describe("focus hold on blur", () => {
  it("never sets the hold, only keeps or clears it", () => {
    expect(focusHoldAfterBlur(false, true)).toBe(false);
    expect(focusHoldAfterBlur(true, true)).toBe(true);
    expect(focusHoldAfterBlur(true, false)).toBe(false);
    expect(focusHoldAfterBlur(false, false)).toBe(false);
  });
});
