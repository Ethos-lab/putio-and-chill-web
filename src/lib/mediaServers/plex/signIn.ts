/** Signing in to Plex with a PIN, a port of native's PlexSignIn: show a 4-character code, the user enters it at
 * plex.tv/link, and once it's claimed the account and its servers are read. A state machine the dialog renders. */
import type { PlexResource, PlexTV } from "./plexTV";

export const PLEX_TEXT = {
  asking: "Asking Plex for a code",
  enterCode: "Go to plex.tv/link and enter this code.",
  openLink: "Open plex.tv/link",
  waiting: "Waiting for you to enter it",
  expired: "The code expired. Try again.",
  failed: "Couldn't sign in to Plex. Try again.",
  link: "https://plex.tv/link" as const,
};

const POLL_MS = 2000;
const TIMEOUT_MS = 600_000;
/** Failed polls in a row that are tried again (a network blip); one more ends the sign-in (as native). */
const TOLERATED_FAILURES = 3;

export type PlexSignInState =
  | { step: "asking" } | { step: "code"; code: string } | { step: "signingIn" }
  | { step: "done"; account: { username: string; uuid: string }; token: string; servers: PlexResource[] }
  | { step: "failed"; message: string };

export class PlexPinSignIn {
  state: PlexSignInState = { step: "asking" };
  onChange?: (s: PlexSignInState) => void;
  /** Bumped by `start` and `cancel`: a run that sees another number after an await stops quietly. */
  private generation = 0;
  private abort = new AbortController();
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly deps: { tv: PlexTV; sleep?: (ms: number) => Promise<void>; now?: () => number }) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = deps.now ?? (() => Date.now());
  }

  private set(state: PlexSignInState) {
    this.state = state;
    this.onChange?.(state);
  }

  /** Asks for a code, then checks every 2 s (up to 10 minutes) whether it was entered. Returns when it ends. */
  async start(): Promise<void> {
    const g = ++this.generation;
    this.abort.abort();
    const abort = (this.abort = new AbortController());
    const stopped = () => g !== this.generation;
    const { tv } = this.deps;
    const fail = (message: string) => { if (!stopped()) this.set({ step: "failed", message }); };
    this.set({ step: "asking" });
    try {
      const pin = await tv.createPin(abort.signal);
      if (stopped()) return;
      this.set({ step: "code", code: pin.code });
      const deadline = this.now() + TIMEOUT_MS;
      let failedPolls = 0;
      while (this.now() < deadline) {
        await this.sleep(POLL_MS);
        if (stopped()) return;
        let token: string | undefined | "expired";
        try {
          token = await tv.pinToken(pin.id, abort.signal);
          failedPolls = 0;
        } catch (e) {
          if (stopped()) return;
          failedPolls += 1;
          if (failedPolls > TOLERATED_FAILURES) throw e;
          continue;
        }
        if (stopped()) return;
        if (token === "expired") { fail(PLEX_TEXT.expired); return; }
        if (token === undefined) continue;
        this.set({ step: "signingIn" });
        const account = await tv.user(token, abort.signal);
        const servers = await tv.servers(token, abort.signal);
        if (stopped()) return;
        this.set({ step: "done", account, token, servers });
        return;
      }
      fail(PLEX_TEXT.expired);
    } catch {
      fail(PLEX_TEXT.failed);
    }
  }

  /** Stops a sign-in that is waiting for its code; the state stays as it was. */
  cancel(): void {
    this.generation++;
    this.abort.abort();
  }
}
