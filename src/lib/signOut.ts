/** What signing out forgets, so another account never sees this one's: the person (library, watch state, My List,
 * searches, subtitle picks, ratings), the intro times and learned credits lengths (keyed by the episodes and shows played),
 * the chapter cache, the lists of titles asked "How was it?" about, the search sources file, the downloads sent from here (as the native TransferMonitor
 * does) and the sources' last errors, and the IMDb watch history (its saved key and ratings index, and a loaded store's memory, so a load still running can't write it back). Records kept per account (Keep one version's handled transfers) stay: they're
 * already that account's own. Before that, the profile in use gets its last save (`leaveAccount`). The profile copies
 * go too, only the deleted-here memory stays. Media servers and their sign-ins stay: they are this browser's, not the
 * put.io account's. */
import { clearLastSourceErrors } from "../api/sources";
import { clearIMDbRatings } from "./imdbRatings";
import { keys, writeString } from "./storage";
import { clearChapters } from "./player/chapters/cache";
import { clearPerson } from "./personClear";
import { readApplied, writeApplied } from "./profiles/appliedRecord";
import { forgetProfileCopies } from "./profiles/forgetCopies";
import { updateSettings } from "./settings";
import { clearRatingAsks } from "./ratings";
import { clearPendingTransfers } from "./smartGet";
import { clearSourcesFile } from "./sourcesFile";

/** The profile controller's sign-out (capture, one save of at most 5 s, then its copies forgotten), while it's there.
 * False: refused (a Kids profile in use without the PIN, unless `force`). */
type Leave = (force: boolean) => Promise<boolean>;
let leaving: Leave | undefined;

/** Registers what `leaveAccount` runs; the returned function takes it away again. */
export function setLeaveAccount(leave: Leave): () => void {
  leaving = leave;
  return () => { if (leaving === leave) leaving = undefined; };
}

/** The first step of signing out, before the token goes: the profile in use is saved to put.io (≤ 5 s), then the
 * account's profile copies are forgotten. False: don't sign out (a Kids profile is in use and the PIN wasn't entered;
 * with the profile code not loaded yet, the applied record decides). `force`: put.io no longer accepts the sign-in,
 * so it goes regardless. Never throws. */
export async function leaveAccount(options: { force?: boolean } = {}): Promise<boolean> {
  const force = options.force ?? false;
  if (!leaving) return force || !readApplied()?.isKids;
  try {
    return await leaving(force);
  } catch (error) {
    console.warn("Profiles: leaving the account didn't finish.", error);
    return true;
  }
}

let epoch = 0;

/** Moves on at every sign-out: a player open since an earlier value saves nothing (its plays would land in the
 * cleared library, the next account's). */
export const accountEpoch = (): number => epoch;

export function forgetAccount(): void {
  epoch += 1;
  // The profile controller's leave reset the person already (and the record). Without it loaded, a record of another
  // profile still here means the defaults (main's copy isn't at hand): its media-server watch state isn't kept.
  clearPerson(readApplied()?.isMain === false ? "none" : "current");
  clearRatingAsks();
  clearChapters();
  // Written here, not through the player modules (they'd join the first load): the keys are the episodes and shows played: a viewing history on a shared browser.
  writeString(keys.introTimes, null);
  writeString(keys.creditsSamples, null);
  // Nothing of a profile is held any more (also when the profile code never loaded): the record, and the family's
  // profile copies kept in this browser (the controller's leave already did this when it ran).
  writeApplied(undefined);
  forgetProfileCopies();
  clearSourcesFile();
  clearPendingTransfers();
  clearLastSourceErrors();
  // The IMDb watch history: its key directly (the store stays out of the first load); a loaded store forgets its memory
  // through the hook `clearIMDbRatings` runs.
  writeString(keys.watchHistory, null);
  clearIMDbRatings();
  // The person's own MDBList key: the next account on a shared browser must not inherit it (settings are in the first load).
  updateSettings({ mdblistKey: null });
}
