/** Connecting a Jellyfin server, a port of native's JellyfinSignIn: check the address, then sign in with a password or
 * Quick Connect. A state machine the Add Jellyfin dialog renders; nothing here stores, logs or shows a password. */
import { HttpError } from "../http";
import { AddressError, normalizeAddress, REACH_BLOCKED, reachOf, type Reach } from "../serverAddress";
import type { JellyfinServer } from "../store";
import { JellyfinClient, type JellyfinAuth } from "./client";

export const JELLYFIN_TEXT = {
  badAddress: "Enter the server's address, like 192.168.1.20:8096 or https://jellyfin.example.com.",
  insecure: "Use https:// for servers outside your home network.",
  unreachable: "Couldn't reach a Jellyfin server at that address.",
  wrongPassword: "Wrong username or password.",
  couldntSignIn: "Couldn't sign in. Check the address and try again.",
  codeTimedOut: "The code wasn't approved in time. Try again.",
  quickConnectFailed: "Quick Connect didn't work. Try again or sign in with your password.",
  noIdentity: "That server didn't identify itself.",
};

const POLL_MS = 3000;
const QUICK_CONNECT_MS = 300_000;
/** A network blip: polls go on, and give up only after this many fail in a row. */
const FAILED_POLLS = 3;

export type JellyfinSignInState =
  | { step: "address" } | { step: "checking" }
  | { step: "choose"; address: string; serverName: string; quickConnect: boolean; reach: Reach }
  | { step: "waiting"; address: string; serverName: string; code: string }
  | { step: "signingIn" }
  | { step: "done"; server: JellyfinServer; token: string }
  | { step: "failed"; message: string; back: "address" | "choose" };

interface Checked { client: JellyfinClient; choice: Extract<JellyfinSignInState, { step: "choose" }>; serverID: string }

export class JellyfinSignIn {
  state: JellyfinSignInState = { step: "address" };
  onChange?: (s: JellyfinSignInState) => void;
  /** Bumped by every step, `check` and `cancel`: a step that sees another number after an await stops quietly. */
  private generation = 0;
  private checked: Checked | undefined;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly deps: {
    fetch: typeof fetch; deviceID: string; page: { protocol: string }; localNetworkAccess: () => Promise<boolean>;
    sleep?: (ms: number) => Promise<void>; now?: () => number;
  }) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = deps.now ?? (() => Date.now());
  }

  private set(state: JellyfinSignInState) {
    this.state = state;
    this.onChange?.(state);
  }

  /** Reads the server's name and whether Quick Connect is on. A new address ends any Quick Connect still waiting. */
  async check(addressText: string): Promise<void> {
    const g = ++this.generation;
    this.checked = undefined;
    const fail = (message: string) => this.set({ step: "failed", message, back: "address" });
    let address: string;
    try {
      address = normalizeAddress(addressText);
    } catch (e) {
      fail(e instanceof AddressError && e.problem === "insecureRemote" ? JELLYFIN_TEXT.insecure : JELLYFIN_TEXT.badAddress);
      return;
    }
    this.set({ step: "checking" });
    const reach = reachOf(address, this.deps.page, await this.deps.localNetworkAccess());
    if (g !== this.generation) return;
    if (reach === "blocked") { fail(REACH_BLOCKED); return; }
    const client = new JellyfinClient({ address, deviceID: this.deps.deviceID, fetch: this.deps.fetch, localNetwork: reach === "localNetwork" });
    let info: Awaited<ReturnType<JellyfinClient["publicInfo"]>>;
    try {
      info = await client.publicInfo();
    } catch {
      // Off, another kind of server, or not allowing this site: native says the same for all of them.
      if (g === this.generation) fail(JELLYFIN_TEXT.unreachable);
      return;
    }
    if (g !== this.generation) return;
    const quickConnect = await client.quickConnectEnabled().catch(() => false);
    if (g !== this.generation) return;
    const choice = { step: "choose" as const, address, serverName: info.name, quickConnect, reach };
    this.checked = { client, choice, serverID: info.serverID };
    this.set(choice);
  }

  async withPassword(username: string, password: string): Promise<void> {
    const checked = this.checked;
    if (!checked) return;
    const g = ++this.generation;
    this.set({ step: "signingIn" });
    let auth: JellyfinAuth;
    try {
      auth = await checked.client.signIn(username, password);
    } catch (e) {
      if (g !== this.generation) return;
      const wrong = e instanceof HttpError && e.status === 401;
      this.set({ step: "failed", message: wrong ? JELLYFIN_TEXT.wrongPassword : JELLYFIN_TEXT.couldntSignIn, back: "choose" });
      return;
    }
    if (g === this.generation) this.finish(checked, auth);
  }

  /** Asks for a code, then waits (every 3 s, up to 5 minutes) for it to be approved on another device, and signs in. */
  async withQuickConnect(): Promise<void> {
    const checked = this.checked;
    if (!checked) return;
    const g = ++this.generation;
    const stopped = () => g !== this.generation;
    const failed = (message: string) => this.set({ step: "failed", message, back: "choose" });
    const { client, choice } = checked;
    let quick: { secret: string; code: string };
    try {
      quick = await client.quickConnectStart();
    } catch {
      if (!stopped()) failed(JELLYFIN_TEXT.quickConnectFailed);
      return;
    }
    if (stopped()) return;
    const waiting: JellyfinSignInState = { step: "waiting", address: choice.address, serverName: choice.serverName, code: quick.code };
    this.set(waiting);
    const deadline = this.now() + QUICK_CONNECT_MS;
    let failedPolls = 0;
    while (this.now() < deadline) {
      await this.sleep(POLL_MS);
      if (stopped()) return;
      try {
        const approved = await client.quickConnectApproved(quick.secret);
        if (stopped()) return;
        failedPolls = 0;
        if (!approved) continue;
        this.set({ step: "signingIn" });
        const auth = await client.quickConnectSignIn(quick.secret);
        if (stopped()) return;
        this.finish(checked, auth);
        return;
      } catch {
        if (stopped()) return;
        // As native: a failed sign-in after approval counts as a failed poll too.
        if (this.state.step === "signingIn") this.set(waiting);
        failedPolls += 1;
        if (failedPolls >= FAILED_POLLS) { failed(JELLYFIN_TEXT.quickConnectFailed); return; }
      }
    }
    if (!stopped()) failed(JELLYFIN_TEXT.codeTimedOut);
  }

  /** The dialog's Back: stops whatever runs, then shows the server choice again when the server was checked (after a
   * failed sign-in or Quick Connect), else the address. */
  back(): void {
    this.generation++;
    const toChoice = this.checked && !(this.state.step === "failed" && this.state.back === "address");
    this.set(toChoice ? this.checked!.choice : { step: "address" });
  }

  /** Stops whatever runs: back to the choice when the server was checked, else to the address. */
  cancel(): void {
    this.generation++;
    const busy = this.state.step === "checking" || this.state.step === "waiting" || this.state.step === "signingIn";
    if (busy) this.set(this.checked ? this.checked.choice : { step: "address" });
  }

  private finish(checked: Checked, auth: JellyfinAuth) {
    const serverID = auth.serverID || checked.serverID;
    if (!serverID) {
      this.set({ step: "failed", message: JELLYFIN_TEXT.noIdentity, back: "choose" });
      return;
    }
    const server: JellyfinServer = { serverID, name: checked.choice.serverName, address: checked.choice.address, userID: auth.userID, userName: auth.userName };
    this.set({ step: "done", server, token: auth.accessToken });
  }
}
