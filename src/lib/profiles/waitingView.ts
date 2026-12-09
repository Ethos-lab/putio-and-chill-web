/** What the screens show of profiles before the controller is there (signed out, or its code still loading). */
import type { ProfilesSnapshot } from "./profiles";
import type { ProfilesView } from "./controller";

const noProfiles: ProfilesSnapshot = { all: [], unreadable: new Set(), photos: new Map(), version: 0 };
const signedOut: ProfilesView = { profiles: noProfiles, needsPicker: false, unclaimed: false, ready: true };

/** Signed out: nothing to wait for. Signed in: not ready (the player waits) unless the profile code couldn't load for
 * this sign-in (`failedFor` is the put.io it failed for); a Kids profile applied last fails closed (age 0). */
export function waitingView(input: { putio: unknown; failedFor: unknown; appliedKids: boolean }): ProfilesView {
  if (!input.putio) return signedOut;
  const view: ProfilesView = { ...signedOut, ready: input.failedFor === input.putio };
  if (input.appliedKids) view.kidsAge = 0;
  return view;
}
