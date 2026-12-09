import { describe, expect, it } from "vitest";
import { waitingView } from "./waitingView";

describe("waitingView (before the profile controller is there)", () => {
  const a = { token: "a" };
  const b = { token: "b" };

  it("signed out: nothing to wait for", () => {
    expect(waitingView({ putio: undefined, failedFor: undefined, appliedKids: false })).toMatchObject({ ready: true, needsPicker: false });
    expect(waitingView({ putio: undefined, failedFor: a, appliedKids: true }).kidsAge).toBeUndefined();
  });

  it("while the profile code loads: not ready; a Kids profile applied last fails closed", () => {
    expect(waitingView({ putio: a, failedFor: undefined, appliedKids: false })).toMatchObject({ ready: false });
    expect(waitingView({ putio: a, failedFor: undefined, appliedKids: true }).kidsAge).toBe(0);
  });

  it("ready when the code couldn't load for this sign-in, not for another one", () => {
    expect(waitingView({ putio: a, failedFor: a, appliedKids: false }).ready).toBe(true);
    expect(waitingView({ putio: b, failedFor: a, appliedKids: false }).ready).toBe(false);
  });
});
