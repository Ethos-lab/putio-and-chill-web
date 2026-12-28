/** Trying failed downloads again: Retry on one, Retry All on every one shown (the native apps'
 * TransferMonitor.retryFailed). Those put.io had no space for are taken together, so there's one question at most. */
import type { PutioClient, PutioTransfer } from "../api/putio";
import { userMessage } from "./getReasons";
import { isOutOfSpace } from "./makeRoom";
import { offerTitle } from "./makeRoomRun";
import { isFakeTransfer } from "./fakeDownloads";
import { loadSettings } from "./settings";
import { destination, ensureFolder, pendingTransfers, savePendingTransfers, type PendingTransfer } from "./smartGet";
import { isFailed } from "./transfers";

/** Failed, and trying it again may work. A fake would only be fake again: another version is what helps. */
export const canRetry = (t: PutioTransfer, p: PendingTransfer | undefined, bad: Set<string>) => isFailed(t) && !isFakeTransfer(t, p, bad);

const sameTarget = (a: PendingTransfer, b: PendingTransfer) =>
  a.kind === b.kind && a.season === b.season && a.episode === b.episode
  && (a.tmdbID > 0 ? a.tmdbID === b.tmdbID : b.tmdbID <= 0 && a.title === b.title);

/** What Retry All tries again, of the downloads `shown`. One whose title was sent again since is done with: trying
 * both would get it twice. */
export function retryable(shown: PutioTransfer[], pending: PendingTransfer[], bad: Set<string>): PutioTransfer[] {
  const listed = pending.filter((p) => shown.some((t) => t.id === p.transferID));
  return shown.filter((t) => {
    const p = listed.find((x) => x.transferID === t.id);
    return canRetry(t, p, bad) && !(p && listed.some((x) => x !== p && x.addedAt > p.addedAt && sameTarget(x, p)));
  });
}

/** What a download is called: "Severance · Season 2", or put.io's name for one the app didn't send. */
export const downloadTitle = (t: PutioTransfer, p: PendingTransfer | undefined) =>
  (p ? offerTitle(p.title, p.kind, p.season, p.episode) : t.name ?? "This download");

/** A transfer on its way again, and the one it was (`from`; the same id, unless put.io had to be sent it again). */
export interface Revived { from: number; transfer: PutioTransfer }
type RetryPutio = Pick<PutioClient, "transfers" | "retryTransfer" | "addTransfer" | "list" | "createFolder">;

/** Tries one again and goes on following it: the same transfer when put.io has it running or finished after all,
 * retried when it failed, or sent again when put.io no longer lists it. */
async function revive(putio: RetryPutio, id: number, live: PutioTransfer[], now: number): Promise<Revived> {
  const current = live.find((t) => t.id === id);
  const p = pendingTransfers().find((x) => x.transferID === id);
  let transfer: PutioTransfer;
  if (current && !isFailed(current)) transfer = current;
  else if (current) transfer = (await putio.retryTransfer(id)) ?? current;
  else {
    if (!p?.link) throw new Error("put.io no longer has this download. Get it again.");
    const { rootID, path } = destination(loadSettings(), p.kind, p.title, p.season);
    transfer = await putio.addTransfer(p.link, await ensureFolder(putio, rootID, path));
  }
  // put.io may still report the old error for a moment: it's queued again either way.
  if (isFailed(transfer)) transfer = { ...transfer, status: "IN_QUEUE", error_message: undefined, percent_done: 0 };
  if (p) savePendingTransfers([{ ...p, transferID: transfer.id, addedAt: now }, ...pendingTransfers().filter((x) => x.transferID !== id && x.transferID !== transfer.id)]);
  return { from: id, transfer };
}

async function reviveEach(putio: RetryPutio, items: PutioTransfer[], now: number): Promise<{ revived: Revived[]; errors: unknown[] }> {
  const revived: Revived[] = [], errors: unknown[] = [];
  if (!items.length) return { revived, errors };
  let live: PutioTransfer[];
  try { live = await putio.transfers(); } catch (error) { return { revived, errors: items.map(() => error) }; }
  // One after another: each changes the followed downloads.
  for (const t of items) {
    try { revived.push(await revive(putio, t.id, live, now)); } catch (error) { errors.push(error); }
  }
  return { revived, errors };
}

/** What came of the ones that need space: `run` went through (`note` says what went to make room), the question was
 * answered no, or something failed. */
export type RoomOutcome = { kind: "retried"; note?: string } | { kind: "declined" } | { kind: "failed"; message: string };

/** Tries `items` again. `withRoom` makes the space for the ones put.io had none for, all together, then calls `run`. */
export async function retryDownloads(putio: RetryPutio, items: PutioTransfer[], withRoom: (short: PutioTransfer[], run: () => Promise<void>) => Promise<RoomOutcome>, now = Date.now()): Promise<{ message: string; revived: Revived[] }> {
  if (!items.length) return { message: "Nothing to try again.", revived: [] };
  const titleOf = (t: PutioTransfer) => downloadTitle(t, pendingTransfers().find((p) => p.transferID === t.id));
  const title = titleOf(items[0]);
  const short = items.filter((t) => isOutOfSpace(t.error_message));
  const { revived, errors } = await reviveEach(putio, items.filter((t) => !short.includes(t)), now);
  let left = "", note: string | undefined;
  if (short.length) {
    let outcome: RoomOutcome;
    try {
      outcome = await withRoom(short, async () => {
        const more = await reviveEach(putio, short, now);
        revived.push(...more.revived);
        errors.push(...more.errors);
        // Some of several failing is said below; all of them is an error.
        if (!more.revived.length) throw more.errors[0];
      });
    } catch (error) {
      outcome = { kind: "failed", message: userMessage(error) };
    }
    if (outcome.kind === "retried") note = outcome.note;
    else if (outcome.kind === "failed") left = outcome.message;
    else left = items.length === 1 ? `${title} wasn't retried.` : short.length === 1 ? `${titleOf(short[0])} still needs space.` : `${short.length} still need space.`;
  }
  const failed = errors.length && !left ? `${errors.length} couldn't be.` : "";
  if (note) return { message: errors.length ? `${note}. ${errors.length} couldn't be tried again.` : note, revived };
  if (items.length === 1) return { message: left || (revived.length ? `Trying ${title} again` : userMessage(errors[0])), revived };
  if (!revived.length) return { message: left || `Couldn't try them again. ${userMessage(errors[0])}`, revived };
  const trying = `Trying ${revived.length} download${revived.length === 1 ? "" : "s"} again`;
  return { message: [trying, left || failed].filter(Boolean).join(". "), revived };
}

/** put.io's list with the ones on their way again in place of the failed ones, until it's next read. */
export function withRevived(live: PutioTransfer[], revived: Revived[]): PutioTransfer[] {
  const ids = new Set(revived.flatMap((r) => [r.from, r.transfer.id]));
  const at = new Map(revived.map((r) => [r.from, r.transfer]));
  const kept = live.flatMap((t) => (at.has(t.id) ? [at.get(t.id)!] : ids.has(t.id) ? [] : [t]));
  return [...revived.filter((r) => !live.some((t) => t.id === r.from)).map((r) => r.transfer), ...kept];
}
