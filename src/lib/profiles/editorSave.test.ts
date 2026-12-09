import { describe, expect, it } from "vitest";
import { HISTORY_PROBLEM, PIN_NEEDED } from "./controller";
import { SAVE_PROBLEM } from "./profiles";
import { claimOutcome, pickOutcome, updateProblem } from "./editorSave";

describe("claimOutcome (Save again after the history couldn't be moved)", () => {
  it("done once the profile has the history", () => {
    expect(claimOutcome({ claimed: true, stillHeld: false })).toEqual({ done: true, tookHistory: true });
  });

  it("done without it when nothing is held any more (it went elsewhere meanwhile): no problem shown", () => {
    expect(claimOutcome({ claimed: false, stillHeld: false })).toEqual({ done: true, tookHistory: false });
  });

  it("stays with the history problem while the history is still held", () => {
    expect(claimOutcome({ claimed: false, stillHeld: true })).toEqual({ done: false, problem: HISTORY_PROBLEM });
  });
});

describe("updateProblem", () => {
  it("is put.io's save problem when the edit wasn't taken", () => {
    expect(updateProblem(true)).toBeUndefined();
    expect(updateProblem(false)).toBe(SAVE_PROBLEM);
    expect(SAVE_PROBLEM).toBe("Couldn't reach put.io to save profiles.");
  });
});

describe("pickOutcome", () => {
  it("a pick refused for the PIN isn't a switch: Who's watching? asks for the PIN", () => {
    expect(pickOutcome(PIN_NEEDED)).toEqual({ kind: "askPin" });
    expect(pickOutcome(HISTORY_PROBLEM)).toEqual({ kind: "problem", problem: HISTORY_PROBLEM });
    expect(pickOutcome(undefined)).toEqual({ kind: "done" });
  });
});
