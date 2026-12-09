/** "Forgot PIN?" (port of native `checkPutioAccount`): put.io's code sign-in (put.io/link, as on the sign-in page and
 * Apple TV) with the account this app uses. The token it gives is only asked whose account it is, then dropped: never
 * stored, logged or put in an error. */
import type { PutioAccount } from "../../api/putio";

export type AccountCheck = "same" | "different" | "couldNotCheck";

/** How often put.io is asked whether the code was entered (as the sign-in page). */
export const FORGOT_POLL_MS = 3_000;

/** user_id when both have one, else lower-cased user names; either missing → couldNotCheck. */
export function sameAccount(mine: PutioAccount | undefined, theirs: PutioAccount | undefined): AccountCheck {
  if (!mine || !theirs) return "couldNotCheck";
  if (typeof mine.user_id === "number" && typeof theirs.user_id === "number") return mine.user_id === theirs.user_id ? "same" : "different";
  const a = (mine.username ?? "").trim().toLowerCase();
  const b = (theirs.username ?? "").trim().toLowerCase();
  if (a === "" || b === "") return "couldNotCheck";
  return a === b ? "same" : "different";
}

export interface ForgotPinDeps {
  request(): Promise<{ code: string }>;
  /** The token once the code was entered at put.io/link; null while it waits. */
  poll(code: string): Promise<string | null>;
  accountFor(token: string): Promise<PutioAccount>;
  mine(): Promise<PutioAccount>;
  onCode(code: string): void;
  signal: AbortSignal;
  /** Between polls (default: FORGOT_POLL_MS, ended by the signal). */
  wait?(ms: number, signal: AbortSignal): Promise<void>;
}

/** Device-code sign-in: shows the code, polls; the token is only asked for its account, never stored. put.io not
 * answering (the code, the polling, either account) is `couldNotCheck`. Rejects with an AbortError (and nothing of the
 * token) when the signal aborts. */
export async function forgotPinSignIn(deps: ForgotPinDeps): Promise<AccountCheck> {
  const { signal } = deps;
  const wait = deps.wait ?? sleep;
  const stopIfAborted = () => { if (signal.aborted) throw aborted(); };
  stopIfAborted();
  let token: string | null = null;
  try {
    const { code } = await deps.request();
    stopIfAborted();
    deps.onCode(code);
    while (token === null) {
      await wait(FORGOT_POLL_MS, signal);
      stopIfAborted();
      token = await deps.poll(code);
      stopIfAborted();
    }
  } catch {
    // Errors here carry no token yet; an abort becomes a plain AbortError either way.
    stopIfAborted();
    return "couldNotCheck";
  }
  let check: AccountCheck;
  try {
    const [mine, theirs] = await Promise.all([deps.mine(), deps.accountFor(token)]);
    check = sameAccount(mine, theirs);
  } catch {
    // Whatever put.io (or the request) said may quote the token: dropped, never passed on.
    check = "couldNotCheck";
  }
  stopIfAborted();
  return check;
}

function aborted(): Error {
  const error = new Error("Forgot PIN was cancelled.");
  error.name = "AbortError";
  return error;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
