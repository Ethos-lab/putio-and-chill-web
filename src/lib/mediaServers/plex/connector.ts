/** Which of a Plex server's addresses requests go to: a port of native's PlexConnector and
 * PlexServerRecord.preferredConnections.
 *
 * The server's token goes only to an address that proved it is this server (`GET /identity`, tokenless, answering with
 * its machine identifier). An https address (`*.plex.direct` included) is held to that by TLS too; a plain-http one
 * (only ever on the home network) has nothing else, so before its first authenticated request, again once 600 s have
 * passed and after a network failure, it is asked who it is first. One that doesn't answer as this server is replaced
 * by a new pick. */
import { HttpError, ParseError, ReachError } from "../http";
import type { Reach } from "../serverAddress";
import type { PlexServerRecord } from "../store";
import type { PlexServerClient } from "./client";

export interface PlexEndpoint { uri: string; kind: "local" | "remote" | "relay"; isHTTPS: boolean }

const KINDS: PlexEndpoint["kind"][] = ["local", "remote", "relay"];
const PROBE_TIMEOUT_MS = 5000;
const REVERIFY_AFTER_MS = 600_000;
/** How long https addresses race alone before plain-http ones of the same class join (native's httpsHeadStart). */
const HTTPS_HEAD_START_MS = 300;

const isHTTPS = (uri: string) => /^https:/i.test(uri);
const rank = (kind: PlexEndpoint["kind"] | undefined) => (kind === undefined ? 3 : KINDS.indexOf(kind));

/** The order addresses are tried in: on the home network, then direct over the internet, then Plex's relay; within
 * each, https before plain http. Plain http only on the home network (a remote or relay one would send the token in
 * the clear). The relay flag is read before the local one, as native. Addresses this page can't reach are left out. */
export function preferredConnections(record: PlexServerRecord, reach: (uri: string) => Reach): PlexEndpoint[] {
  const endpoints = record.connections.map((c): PlexEndpoint => ({ uri: c.uri, kind: c.isRelay ? "relay" : c.isLocal ? "local" : "remote", isHTTPS: isHTTPS(c.uri) }));
  return KINDS.flatMap((kind) => {
    const group = endpoints.filter((e) => e.kind === kind);
    const https = group.filter((e) => e.isHTTPS);
    return kind === "local" ? [...https, ...group.filter((e) => !e.isHTTPS)] : https;
  }).filter((e) => reach(e.uri) !== "blocked");
}

/** The address can't be reached (no answer, a timeout); not a server that answered with an error, nor a cancel. */
function isUnreachable(e: unknown): boolean {
  if (e instanceof HttpError || e instanceof ParseError) return false;
  if (e instanceof DOMException && e.name === "AbortError") return false;
  return e instanceof ReachError || (e instanceof Error && e.name === "TimeoutError") || e instanceof TypeError;
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});

export class PlexConnector {
  private readonly serverID: string;
  private readonly endpoints: PlexEndpoint[];
  private readonly probeTimeoutMs: number;
  private readonly reverifyAfterMs: number;
  private readonly makeClient: (uri: string) => PlexServerClient;
  private readonly onChange?: (uri: string | undefined) => void;
  private readonly now: () => number;
  private currentURI: string | undefined;
  /** When the address in use last proved who it is; undefined when it hasn't (yet, or since a network failure). */
  private verifiedAt: number | undefined;
  private picking: Promise<PlexEndpoint | undefined> | undefined;
  private verifying: { uri: string; answer: Promise<boolean> } | undefined;
  private upgrading = false;

  constructor(p: {
    serverID: string; endpoints: PlexEndpoint[]; current?: string; probeTimeoutMs?: number; reverifyAfterMs?: number;
    makeClient: (uri: string) => PlexServerClient; onChange?: (uri: string | undefined) => void; now?: () => number;
  }) {
    this.serverID = p.serverID;
    this.endpoints = p.endpoints;
    // A remembered address that's no longer one to use (plain http away from home, or blocked here) is picked again.
    this.currentURI = p.endpoints.some((e) => e.uri === p.current) ? p.current : undefined;
    this.probeTimeoutMs = p.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
    this.reverifyAfterMs = p.reverifyAfterMs ?? REVERIFY_AFTER_MS;
    this.makeClient = p.makeClient;
    if (p.onChange) this.onChange = p.onChange;
    this.now = p.now ?? (() => Date.now());
  }

  get current(): PlexEndpoint | undefined { return this.endpoint(this.currentURI); }
  private endpoint(uri: string | undefined) { return uri === undefined ? undefined : this.endpoints.find((e) => e.uri === uri); }

  /** Runs `use` with a verified client; when the address stopped answering, another one is picked and `use` runs once
   * more there (a server that answered with an error isn't retried). */
  async run<T>(use: (client: PlexServerClient, endpoint: PlexEndpoint) => Promise<T>): Promise<T> {
    const base = await this.base();
    try {
      return await use(this.makeClient(base.uri), base);
    } catch (e) {
      if (!isUnreachable(e)) throw e;
      const other = await this.repick();
      if (!other || other.uri === base.uri) throw e;
      return use(this.makeClient(other.uri), other);
    }
  }

  /** The address in use; the first time, one is picked. A plain-http one is checked first when it's due. */
  private async base(): Promise<PlexEndpoint> {
    const url = this.currentURI;
    if (url !== undefined) {
      if (this.isTrusted(url)) return this.endpoint(url)!;
      const ok = await this.verify(url);
      // A pick that finished meanwhile chose a proven address.
      if (this.currentURI !== undefined && this.currentURI !== url) return this.endpoint(this.currentURI)!;
      if (ok) return this.endpoint(url)!;
    }
    const picked = await this.repick();
    if (picked) return picked;
    throw new ReachError("Plex");
  }

  /** https relies on TLS; plain http on a check younger than `reverifyAfterMs`. */
  private isTrusted(uri: string): boolean {
    // Native's isTrusted (pinned by its aRememberedHttpsAddressIsntReverified): an https address, a remembered one
    // included, gets the token without a fresh /identity, because TLS binds the plex.direct name to its server.
    if (isHTTPS(uri)) return true;
    return this.verifiedAt !== undefined && this.now() - this.verifiedAt < this.reverifyAfterMs;
  }

  /** Asks `uri` who it is; callers at the same time share one check. */
  private async verify(uri: string): Promise<boolean> {
    if (this.verifying?.uri === uri) return this.verifying.answer;
    const answer = this.answersAsServer(uri, new AbortController().signal);
    this.verifying = { uri, answer };
    const ok = await answer;
    if (this.verifying?.uri === uri) this.verifying = undefined;
    if (ok && this.currentURI === uri) this.verifiedAt = this.now();
    return ok;
  }

  /** Tries the classes in order; the first address to answer as this server is used from now on. Undefined (and the
   * address in use kept, to be checked again before its next use) when none does. Callers share one pick. */
  private async repick(): Promise<PlexEndpoint | undefined> {
    if (this.picking) return this.picking;
    this.picking = this.pick(this.endpoints);
    const picked = await this.picking;
    this.picking = undefined;
    if (!picked) this.verifiedAt = undefined;
    this.adopt(picked);
    return picked;
  }

  /** When the address in use isn't a local one, probes the better classes without making the caller wait; one that
   * answers is used for the next requests. Never swaps for a worse class. */
  upgradeInBackground(): void {
    const now = this.current;
    if (this.upgrading || this.picking || !now) return;
    const better = this.endpoints.filter((e) => rank(e.kind) < rank(now.kind));
    if (better.length === 0) return;
    this.upgrading = true;
    void this.pick(better).then((picked) => {
      this.upgrading = false;
      if (picked && rank(picked.kind) < rank(this.current?.kind)) this.adopt(picked);
    });
  }

  /** `picked` has just proven who it is. */
  private adopt(picked: PlexEndpoint | undefined): void {
    if (!picked) return;
    this.verifiedAt = this.now();
    if (picked.uri === this.currentURI) return;
    this.currentURI = picked.uri;
    this.onChange?.(picked.uri);
  }

  /** Whether `uri` answers a tokenless `/identity` as this server within the probe timeout. Another server at the same
   * address (a home network's 192.168.1.20 is someone else's elsewhere) doesn't count. */
  private async answersAsServer(uri: string, signal: AbortSignal): Promise<boolean> {
    const abort = new AbortController();
    const stop = () => abort.abort();
    signal.addEventListener("abort", stop, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<undefined>((resolve) => { timer = setTimeout(() => { abort.abort(); resolve(undefined); }, this.probeTimeoutMs); });
      const id = await Promise.race([this.makeClient(uri).identity(abort.signal), timeout]);
      return id === this.serverID;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
  }

  /** `endpoints` in preference order: class by class; within a class the addresses are probed together, https ones
   * first and plain http after a 300 ms head start. */
  private async pick(endpoints: PlexEndpoint[]): Promise<PlexEndpoint | undefined> {
    for (const kind of KINDS) {
      const group = endpoints.filter((e) => e.kind === kind);
      if (group.length === 0) continue;
      const hasHTTPS = group.some((e) => e.isHTTPS);
      const abort = new AbortController();
      const winner = await new Promise<PlexEndpoint | undefined>((resolve) => {
        let left = group.length;
        for (const e of group) {
          void (async () => {
            if (hasHTTPS && !e.isHTTPS) await wait(HTTPS_HEAD_START_MS, abort.signal);
            return abort.signal.aborted ? false : this.answersAsServer(e.uri, abort.signal);
          })().then((ok) => {
            left -= 1;
            if (ok && !abort.signal.aborted) { abort.abort(); resolve(e); } else if (left === 0) resolve(undefined);
          });
        }
      });
      if (winner) return winner;
    }
    return undefined;
  }
}
