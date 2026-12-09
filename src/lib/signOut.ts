/** What signing out forgets, so another account never sees this one's: the person (library, watch state, My List,
 * searches, subtitle picks), the search sources file, the downloads sent from here (as the native TransferMonitor
 * does) and the sources' last errors. Records kept per account (Keep one version's handled transfers) stay: they're
 * already that account's own. Before that, the profile in use gets its last save (`leaveAccount`). */
import { clearLastSourceErrors } from "../api/sources";
import { clearPerson } from "./personClear";
import { writeApplied } from "./profiles/appliedRecord";
import { clearPendingTransfers } from "./smartGet";
import { clearSourcesFile } from "./sourcesFile";

/** The profile controller's sign-out (capture, one save of at most 5 s, then its copies forgotten), while it's there. */
let leaving: (() => Promise<void>) | undefined;

/** Registers what `leaveAccount` runs; the returned function takes it away again. */
export function setLeaveAccount(leave: () => Promise<void>): () => void {
  leaving = leave;
  return () => { if (leaving === leave) leaving = undefined; };
}

/** The first step of signing out, before the token goes: the profile in use is saved to put.io (≤ 5 s), then the
 * account's profile copies are forgotten. Never throws. */
export async function leaveAccount(): Promise<void> {
  try {
    await leaving?.();
  } catch (error) {
    console.warn("Profiles: leaving the account didn't finish.", error);
  }
}

let epoch = 0;

/** Moves on at every sign-out: a player open since an earlier value saves nothing (its plays would land in the
 * cleared library, the next account's). */
export const accountEpoch = (): number => epoch;

export function forgetAccount(): void {
  epoch += 1;
  clearPerson();
  // Nothing of a profile is held any more (also when the profile code never loaded).
  writeApplied(undefined);
  clearSourcesFile();
  clearPendingTransfers();
  clearLastSourceErrors();
}
