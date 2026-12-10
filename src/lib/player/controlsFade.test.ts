import { describe, expect, it } from "vitest";
import { mayFade, noHolds, pictureTap, type FadeHolds } from "./controlsFade";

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
