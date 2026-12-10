/** The page put.io's revoked sign-in brings (pages/SignIn.tsx): shown without put.io after `signOut({ revoked })`,
 * until the person goes on without put.io (for this tab's session) or signs in again. */
import { keys, readString, writeString } from "./storage";

const DISMISSED_KEY = "pc.putioDismissed";

export const showRevokedPage = (g: { putio: boolean; revoked: boolean; dismissed: boolean }): boolean => !g.putio && g.revoked && !g.dismissed;

export const isRevoked = (): boolean => readString(keys.putioRevoked) === "1";
/** put.io stopped accepting the sign-in (set before the token goes). */
export function noteRevoked(): void {
  writeString(keys.putioRevoked, "1");
}

export function isDismissed(): boolean {
  try { return sessionStorage.getItem(DISMISSED_KEY) === "1"; } catch { return false; }
}
/** "Continue without put.io": for this tab's session. */
export function dismissRevoked(): void {
  try { sessionStorage.setItem(DISMISSED_KEY, "1"); } catch { /* shown again on the next load */ }
}

/** Signed in again: put.io's earlier sign-out is no longer news, and a later one shows the page again. */
export function noteSignedIn(): void {
  writeString(keys.putioRevoked, null);
  try { sessionStorage.removeItem(DISMISSED_KEY); } catch { /* nothing kept */ }
}
