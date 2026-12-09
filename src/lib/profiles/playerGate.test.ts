import { describe, expect, it } from "vitest";
import { playerMayOpen } from "./playerGate";

describe("playerMayOpen", () => {
  it("waits while it isn't known whether Who's watching? asks first (a page load straight into /play/:id)", () => {
    // Profile code still loading, or put.io's account not read yet: no copies, start not finished.
    expect(playerMayOpen({ ready: false, needsPicker: false, profiles: 0 })).toBe(false);
  });

  it("never opens while a pick is needed: Who's watching? shows instead", () => {
    expect(playerMayOpen({ ready: true, needsPicker: true, profiles: 2 })).toBe(false);
    expect(playerMayOpen({ ready: false, needsPicker: true, profiles: 2 })).toBe(false);
  });

  it("opens once the start finished without a pick needed (none needed with no profiles)", () => {
    expect(playerMayOpen({ ready: true, needsPicker: false, profiles: 2 })).toBe(true);
    expect(playerMayOpen({ ready: true, needsPicker: false, profiles: 0 })).toBe(true);
  });

  it("opens early when the browser's copies already show the pick made here (a reload while watching)", () => {
    expect(playerMayOpen({ ready: false, needsPicker: false, profiles: 2 })).toBe(true);
  });
});
