/** Who sees the welcome flow (native's `amdb.onboarded`): a new browser, until the flow ends. Existing users never do:
 * a put.io token, a media server or a library at start-up sets the flag. In the first load, so kept tiny. */
import { keys, readString, writeString } from "./storage";

export const isOnboarded = (): boolean => readString(keys.onboarded) === "1";
export const markOnboarded = (): void => { writeString(keys.onboarded, "1"); };

/** At start-up. `revoked`: put.io signed this browser out (its token and library already went): an existing user, who
 * sees the revoked page instead. */
export function migrateOnboarded(p: { putioToken: boolean; servers: boolean; library: boolean; revoked?: boolean }): void {
  if (!isOnboarded() && (p.putioToken || p.servers || p.library || p.revoked === true)) markOnboarded();
}

export const needsWelcome = (p: { onboarded: boolean; putioToken: boolean; servers: boolean; library: boolean; forced: boolean }): boolean =>
  p.forced || (!p.onboarded && !p.putioToken && !p.servers && !p.library);

/** Fake mode's `?welcome` (native's `-demoOnboarding`): the flow shows anyway. A production build drops it. */
export const welcomeForced = (): boolean =>
  import.meta.env.VITE_FAKE_PUTIO === "1" && typeof location !== "undefined" && new URLSearchParams(location.search).has("welcome");
