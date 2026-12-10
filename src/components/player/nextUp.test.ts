import { describe, expect, it } from "vitest";
import { nextUpCardState } from "./nextUp";

describe("Next Episode card", () => {
  it("shows from the credits start", () => {
    expect(nextUpCardState(2279, 2400, false, false, 2280)).toBe("hidden");
    expect(nextUpCardState(2280, 2400, false, false, 2280)).toBe("credits");
    expect(nextUpCardState(2280, 2400, false, true, 2280)).toBe("hidden");
    expect(nextUpCardState(2399, 2400, false, false, 2280)).toBe("end");
  });
  it("waits while the server is asked", () => {
    expect(nextUpCardState(2300, 2400, false, false, 2280, true)).toBe("hidden");
  });
  it("without a start: the movie estimate as before", () => {
    expect(nextUpCardState(1320 - 33, 1320, false, false)).toBe("credits");
    expect(nextUpCardState(1320 - 34, 1320, false, false)).toBe("hidden");
  });
});
