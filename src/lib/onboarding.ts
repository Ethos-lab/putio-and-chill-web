/** Who sees the welcome flow (native's `amdb.onboarded`): a new browser, until the flow ends. Existing users never do:
 * a put.io token, a media server, a library, saved settings or put.io's sign-out still to tell at start-up sets the
 * flag. In the first load, so kept tiny. */
import { keys, readString, writeString } from "./storage";

/** What says this browser was used before. `settings`: `pc.settings.v1` is saved (written only on a change; a put.io
 * sign-out leaves it). `revoked`: put.io signed this browser out (its token and library already went), so it sees the
 * revoked page instead. */
export interface UsedBefore { putioToken: boolean; servers: boolean; library: boolean; settings?: boolean; revoked?: boolean }

const usedBefore = (p: UsedBefore): boolean => p.putioToken || p.servers || p.library || p.settings === true || p.revoked === true;

export const isOnboarded = (): boolean => readString(keys.onboarded) === "1";
export const markOnboarded = (): void => { writeString(keys.onboarded, "1"); };

/** At start-up. */
export function migrateOnboarded(p: UsedBefore): void {
  if (!isOnboarded() && usedBefore(p)) markOnboarded();
}

/** The same signals as `migrateOnboarded`, so an existing user skips the flow even when the flag couldn't be written. */
export const needsWelcome = (p: UsedBefore & { onboarded: boolean; forced: boolean }): boolean =>
  p.forced || (!p.onboarded && !usedBefore(p));

/** Fake mode's `?welcome` (native's `-demoOnboarding`): the flow shows anyway. A production build drops it. */
export const welcomeForced = (): boolean =>
  import.meta.env.VITE_FAKE_PUTIO === "1" && typeof location !== "undefined" && new URLSearchParams(location.search).has("welcome");

/** Where the flow ends: the page the browser opened on (a shared link), with its query but without `welcome`. Home for
 * anything that isn't a path on this site. */
export function pathAfterWelcome(pathname: string, search: string): string {
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return "/";
  const query = new URLSearchParams(search);
  query.delete("welcome");
  const rest = query.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}
