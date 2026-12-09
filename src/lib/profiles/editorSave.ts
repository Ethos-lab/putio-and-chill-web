/** What the profile editor does after a save attempt (native `ProfileEditor.save`). */
import { HISTORY_PROBLEM } from "./controller";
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
