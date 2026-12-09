/** What the profile editor does after a save attempt (native `ProfileEditor.save`), and Who's watching? after a pick. */
import { HISTORY_PROBLEM, PIN_NEEDED } from "./controller";
import { SAVE_PROBLEM } from "./profiles";

/** Save again after `HISTORY_PROBLEM`: done once the profile has the history, or once nothing is held any more (it
 * went elsewhere meanwhile); otherwise the editor stays and says so again. */
export function claimOutcome(input: { claimed: boolean; stillHeld: boolean }): { done: true; tookHistory: boolean } | { done: false; problem: string } {
  if (input.claimed) return { done: true, tookHistory: true };
  if (!input.stillHeld) return { done: true, tookHistory: false };
  return { done: false, problem: HISTORY_PROBLEM };
}

/** An edit `update` didn't take (put.io couldn't be reached, or the profile is gone): what the editor shows. */
export function updateProblem(ok: boolean): string | undefined {
  return ok ? undefined : SAVE_PROBLEM;
}

/** What Who's watching? does after `pick`: done, ask for the PIN (refused inside a Kids profile), or say the problem. */
export function pickOutcome(result: string | typeof PIN_NEEDED | undefined): { kind: "done" } | { kind: "askPin" } | { kind: "problem"; problem: string } {
  if (result === PIN_NEEDED) return { kind: "askPin" };
  return result === undefined ? { kind: "done" } : { kind: "problem", problem: result };
}
