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
/** A download just sent may not be in put.io's list yet: it counts as running this long. */
const JUST_SENT_MS = 60_000;

/** Every 5 s while a download the app sent is still running, else every 60 s. */
export function pollInterval(pending: PendingTransfer[], live: PutioTransfer[], now: number): number {
  const running = pending.some((p) => {
    const t = live.find((x) => x.id === p.transferID);
    return t ? isRunning(t) : now - p.addedAt < JUST_SENT_MS;
  });
  return running ? POLL_RUNNING_MS : POLL_IDLE_MS;
}
