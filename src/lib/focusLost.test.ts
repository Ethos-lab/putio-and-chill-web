import { describe, expect, it } from "vitest";
import { focusLost } from "./focusLost";

describe("focusLost", () => {
  const body = { isConnected: true };
  it("is true when nothing, the page body or a removed element has focus", () => {
    expect(focusLost(null, body)).toBe(true);
    expect(focusLost(body, body)).toBe(true);
    expect(focusLost({ isConnected: false }, body)).toBe(true);
  });
  it("is false when a control on the page has it", () => {
    expect(focusLost({ isConnected: true }, body)).toBe(false);
  });
});
