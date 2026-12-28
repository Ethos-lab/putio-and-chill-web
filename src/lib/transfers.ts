/** Where each title, season, episode and version is with put.io, from put.io's transfer list and the downloads the
 * app sent (port of the iPhone app's TransferMonitor.latest/season/statusText and StallDetector). Pure: the app-wide
 * watcher (state/transfers.tsx) reads put.io and calls these. */
import type { PutioTransfer } from "../api/putio";
import { infoHashFromMagnet } from "../api/sources/magnet";
import { speed as speedText } from "./format";
import type { PendingTransfer } from "./smartGet";

export type MarkState = { kind: "ready" } | { kind: "downloading"; percent: number; speed?: number; stalled: boolean } | { kind: "failed" };

export const isDone = (t: PutioTransfer) => ["COMPLETED", "SEEDING"].includes((t.status ?? "").toUpperCase());
export const isFailed = (t: PutioTransfer) => (t.status ?? "").toUpperCase() === "ERROR";
/** Queued, downloading or finishing: neither finished nor failed. */
export const isRunning = (t: PutioTransfer) => !isDone(t) && !isFailed(t);

/** Folders queued or running downloads save into: making room never deletes them, or the folders holding them. */
export const busyFolders = (live: PutioTransfer[]): number[] =>
  live.filter((t) => isRunning(t) && t.save_parent_id !== undefined).map((t) => t.save_parent_id!);

/** "42% · 5.1 MB/s" (no speed when unknown or 0), or "Stalled: no peers". */
export function markText(mark: Extract<MarkState, { kind: "downloading" }>): string {
  if (mark.stalled) return "Stalled: no peers";
  return [`${mark.percent}%`, speedText(mark.speed)].filter(Boolean).join(" · ");
}

/** A transfer's progress as the iPhone app says it: "42% · 5.1 MB/s", "42%", or "Stalled: no peers". */
export function statusText(t: PutioTransfer, stalled = false): string {
  return markText({ kind: "downloading", percent: t.percent_done ?? 0, speed: t.down_speed, stalled });
}

export function markFor(t: PutioTransfer | undefined, stalled = false): MarkState | undefined {
  if (!t) return undefined;
  if (isDone(t)) return { kind: "ready" };
  if (isFailed(t)) return { kind: "failed" };
  return { kind: "downloading", percent: t.percent_done ?? 0, speed: t.down_speed || undefined, stalled };
}

/** The info-hash of a magnet link (lowercase hex). */
export const hashOf = (link: string): string | undefined => infoHashFromMagnet(link);

/** The newest download the app sent that matches `test` and put.io still lists. */
function newest(pending: PendingTransfer[], live: PutioTransfer[], test: (p: PendingTransfer, t: PutioTransfer) => boolean) {
  let best: { p: PendingTransfer; t: PutioTransfer } | undefined;
  for (const p of pending) {
    const t = live.find((x) => x.id === p.transferID);
    if (t && test(p, t) && (!best || p.addedAt > best.p.addedAt)) best = { p, t };
  }
  return best;
}

/** The download of the whole `season` that is still running (a finished or failed one doesn't count: an episode the
 * pack lacked is simply not in put.io). */
export function seasonTransfer(pending: PendingTransfer[], live: PutioTransfer[], tmdbID: number, season: number): PutioTransfer | undefined {
  return newest(pending, live, (p, t) => p.tmdbID === tmdbID && p.season === season && p.episode === undefined && isRunning(t))?.t;
}

/** The newest transfer for an episode: its own, or its season's (episode undefined). For a movie or a season, its own. */
export function transferFor(pending: PendingTransfer[], live: PutioTransfer[], tmdbID: number, season?: number, episode?: number): PutioTransfer | undefined {
  const own = newest(pending, live, (p) => p.tmdbID === tmdbID && p.season === season && p.episode === episode);
  if (episode === undefined || season === undefined) return own?.t;
  const pack = newest(pending, live, (p, t) => p.tmdbID === tmdbID && p.season === season && p.episode === undefined && isRunning(t));
  if (!pack) return own?.t;
  return own && own.p.addedAt > pack.p.addedAt ? own.t : pack.t;
}

/** An episode row's mark: a running download first (its own or its season's), then in put.io, then how its last
 * download ended. A finished pack that lacked the episode marks nothing. */
export function episodeMark(t: PutioTransfer | undefined, o: { inPutio: boolean; stalled?: boolean; fake?: boolean; packMissing?: boolean }): MarkState | undefined {
  if (t && isRunning(t)) return markFor(t, o.stalled);
  if (o.inPutio) return { kind: "ready" };
  if (!t) return undefined;
  if (isFailed(t) || o.fake) return { kind: "failed" };
  return o.packMissing ? undefined : { kind: "ready" };
}

/** A season's mark and, for a season download, its text. Episodes downloading on their own show the clock without
 * text. */
export function seasonMark(pending: PendingTransfer[], live: PutioTransfer[], tmdbID: number, season: number, wholeSeasonInPutio: boolean, stalled: Set<number> = new Set()): { state: MarkState; text?: string } | undefined {
  const pack = seasonTransfer(pending, live, tmdbID, season);
  if (pack) return { state: markFor(pack, stalled.has(pack.id))!, text: statusText(pack, stalled.has(pack.id)) };
  const episode = newest(pending, live, (p, t) => p.tmdbID === tmdbID && p.season === season && p.episode !== undefined && isRunning(t));
  if (episode) return { state: markFor(episode.t, stalled.has(episode.t.id))! };
  return wholeSeasonInPutio ? { state: { kind: "ready" } } : undefined;
}

// MARK: Stalls

/** How long a download may sit with no progress and no peers before it's "Stalled: no peers". */
export const STALL_MS = 180_000;
export interface StallState { progress: number; since: number }

/** Port of the iPhone app's StallDetector: downloading, no progress for `STALL_MS`, no peers (and no speed). Returns
 * the state to keep for the next poll. */
export function stallStep(previous: StallState | undefined, t: PutioTransfer, now: number): { state?: StallState; stalled: boolean } {
  if (!["DOWNLOADING", "PREPARING_DOWNLOAD"].includes((t.status ?? "").toUpperCase())) return { stalled: false };
  const progress = t.percent_done ?? 0;
  if (!previous || previous.progress !== progress) return { state: { progress, since: now }, stalled: false };
  return { state: previous, stalled: !t.peers_connected && !t.down_speed && now - previous.since >= STALL_MS };
}

// MARK: Polling

export const POLL_RUNNING_MS = 5_000;
export const POLL_IDLE_MS = 60_000;
/** A download just sent may not be in put.io's list yet, and one just tried again may still show its old error: it
 * counts as running this long. */
const JUST_SENT_MS = 60_000;

/** Every 5 s while a download the app sent is still running (with the Library open, `watchingAll`: any transfer),
 * else every 60 s. */
export function pollInterval(pending: PendingTransfer[], live: PutioTransfer[], now: number, watchingAll = false): number {
  if (watchingAll && live.some(isRunning)) return POLL_RUNNING_MS;
  const running = pending.some((p) => {
    const t = live.find((x) => x.id === p.transferID);
    return t !== undefined && !isFailed(t) ? isRunning(t) : now - p.addedAt < JUST_SENT_MS;
  });
  return running ? POLL_RUNNING_MS : POLL_IDLE_MS;
}

/** Which put.io account the transfer list belongs to, for its cache key: a short hash of the token (never the token
 * itself), so another account never sees this one's list. */
export function accountKey(token: string | undefined): string {
  if (!token) return "signed-out";
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) hash = Math.imul(hash ^ token.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// MARK: Whole season in put.io

/** A season's aired episode numbers: from its episode list when loaded (aired today or earlier, or undated), else
 * from TMDB's last aired episode and the season's episode count (every episode when TMDB doesn't say). */
export function airedEpisodes(season: number, o: { episodes?: { number: number; airDate?: string | null }[]; episodeCount?: number; lastAired?: { season: number; episode: number }; today: string }): number[] {
  if (o.episodes) return o.episodes.filter((e) => !e.airDate || e.airDate <= o.today).map((e) => e.number);
  const count = o.episodeCount ?? 0;
  const upTo = !o.lastAired || season < o.lastAired.season ? count : season === o.lastAired.season ? Math.min(o.lastAired.episode, count || o.lastAired.episode) : 0;
  return Array.from({ length: upTo }, (_, i) => i + 1);
}

/** Every aired episode (at least one) is among `have`. */
export function wholeSeasonInPutio(have: Iterable<number>, aired: number[]): boolean {
  const got = new Set(have);
  return aired.length > 0 && aired.every((n) => got.has(n));
}
