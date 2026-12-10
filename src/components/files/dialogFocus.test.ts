import { describe, expect, it } from "vitest";
import { focusLost } from "./dialogFocus";

describe("a dialog's focus", () => {
  it("is lost when it fell to the page (a focused button went away) or sits on a control that was just disabled", () => {
    expect(focusLost({ isBody: true, inside: false, disabled: false })).toBe(true);
    expect(focusLost({ isBody: false, inside: true, disabled: true })).toBe(true);
  });
  it("is kept on a live control inside, and never taken from something outside (a dialog opened on top)", () => {
    expect(focusLost({ isBody: false, inside: true, disabled: false })).toBe(false);
    expect(focusLost({ isBody: false, inside: false, disabled: false })).toBe(false);
    expect(focusLost({ isBody: false, inside: false, disabled: true })).toBe(false);
  });
});
