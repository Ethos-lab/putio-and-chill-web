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

/** Where the flow ends: the page the browser opened on (a shared link), with its query and hash but without `welcome`.
 * Read as a browser would read it, against a placeholder site: anything that lands elsewhere (`//host`, `/\\host`, a tab
 * or newline in the path), resolves to a path starting with `//`, or doesn't parse is Home. */
const PLACEHOLDER = "https://placeholder.invalid";
export function pathAfterWelcome(pathname: string, search: string, hash = ""): string {
  try {
    const url = new URL(`${pathname}${search}${hash}`, PLACEHOLDER);
    if (url.origin !== PLACEHOLDER) return "/";
    // Dot segments can normalise to "//host…" (`/..//evil.com`), which a browser reads as another site.
    if (url.pathname.startsWith("//")) return "/";
    url.searchParams.delete("welcome");
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}
