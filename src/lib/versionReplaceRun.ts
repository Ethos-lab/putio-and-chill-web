/** Keep one version against put.io, once a new version is ready (the native apps' TransferMonitor.replaceOldCopies):
 * driven by the app-wide transfer watcher (state/transfers.tsx), it carries the watch state over and sends the old
 * copies `oldCopies` names to put.io's Trash, each finished transfer once per account. The rules are in
 * versionReplacer.ts. */
import { isFolder, isVideo, type PutioClient, type PutioTransfer } from "../api/putio";
import type { LibraryEntry } from "./library";
import { holdsOnly } from "./makeRoomRun";
import { packVideos, settledPacks } from "./seasonPack";
import type { PendingTransfer } from "./smartGet";
import { readJSON, writeJSON } from "./storage";
import { isFailed, isRunning } from "./transfers";
import { coverageOf, isInside, oldCopies, replacedMessage, type CopyPlaces } from "./versionReplacer";

const REPLACED_KEY = "pc.versions.replaced.v1";
/** How many handled transfers are remembered (the newest; put.io's transfer ids grow), plus any still followed. */
const REPLACED_KEEP = 200;
/** A new download the library still doesn't show after this long is left alone. */
const GIVE_UP_MS = 30 * 60_000;

const storeKey = (account: string) => `${REPLACED_KEY}.${account}`;

/** Finished transfers of this account already handled (replaced, or nothing to do), so each is handled once. */
export const versionsReplaced = (account: string): number[] => readJSON<number[]>(storeKey(account), []);

/** Saves the handled ids: the newest `REPLACED_KEEP`, and every id the app still follows (never evicted, so an old
 * one can't come back as unhandled). */
function saveReplaced(account: string, ids: number[], followed: ReadonlySet<number>) {
  const sorted = [...new Set(ids)].sort((a, b) => b - a);
  writeJSON(storeKey(account), sorted.filter((id, index) => index < REPLACED_KEEP || followed.has(id)));
}

function markReplaced(account: string, id: number, followed: ReadonlySet<number>) {
  saveReplaced(account, [id, ...versionsReplaced(account)], followed);
}

/** The first time this runs for an account, the downloads the app follows that already finished count as handled:
 * Keep one version starts with the downloads that finish from now on, never an old pair kept on purpose. */
export function seedReplaced(account: string, finishedIDs: number[], followedIDs: number[]) {
  if (readJSON<number[] | null>(storeKey(account), null) !== null) return;
  const followed = new Set(followedIDs);
  saveReplaced(account, finishedIDs.filter((id) => followed.has(id)), followed);
}

/** Being handled now; the new download's videos as put.io listed them; when the wait began; a library read asked. */
const replacing = new Set<number>();
const newVideos = new Map<number, number[]>();
const waitingSince = new Map<number, number>();
const refreshAsked = new Set<number>();

export interface ReplaceDeps {
  putio: Pick<PutioClient, "file" | "list" | "deleteFiles">;
  /** The account this runs for (its handled transfers are kept apart). */
  account: string;
  /** The setting, read when the download is ready. */
  keepOneVersion: () => boolean;
  /** Every download the app follows, with put.io's transfer when it lists it. */
  tracked: () => { pending: PendingTransfer; transfer?: PutioTransfer }[];
  entries: () => LibraryEntry[];
  isRefreshing: () => boolean;
  places: () => CopyPlaces;
  playingFileID: () => number | undefined;
  /** Copies a later position and the watched state from the old file to the new one (pending, for put.io). */
  carry: (from: number, to: number) => void;
  /** Drops files from the library. */
  forget: (ids: number[]) => void;
  /** Sends the carried positions to put.io. */
  sendPositions: () => void;
  /** Reads the library again. */
  refresh: () => void;
  toast: (message: string) => void;
  /** The account that started this is still signed in. */
  stillCurrent: () => boolean;
  now?: () => number;
}

/** The videos in a finished download, from put.io: the file itself, or those in its folder. */
async function readNewVideos(putio: ReplaceDeps["putio"], fileID: number): Promise<number[]> {
  const root = await putio.file(fileID);
  if (isFolder(root)) return (await packVideos(putio, root.id)).map((v) => v.id);
  return isVideo(root) ? [root.id] : [];
}

type Step = "done" | "wait";
const wait = { step: "wait" as Step, replaced: 0 };
const nothing = { step: "done" as Step, replaced: 0 };

async function handle(t: PutioTransfer, p: PendingTransfer, deps: ReplaceDeps, followed: ReadonlySet<number>): Promise<{ step: Step; replaced: number }> {
  const now = deps.now?.() ?? Date.now();
  if (!deps.keepOneVersion() || !(p.tmdbID > 0) || !t.file_id) return nothing;
  // A season's download is settled first (its episodes recorded under the show).
  if (p.kind === "tv" && p.season !== undefined && !(t.id in settledPacks())) return wait;
  if (deps.isRefreshing()) return wait;
  if (!waitingSince.has(t.id)) waitingSince.set(t.id, now);
  if (now - waitingSince.get(t.id)! > GIVE_UP_MS) {
    console.warn(`Keep one version: gave up on transfer ${t.id} after 30 minutes; nothing was replaced`);
    return nothing;
  }

  // Other downloads' files are never old copies: those sent after this one (finished or not) and those still
  // running. One of the same title sent later whose files put.io doesn't name yet: wait until it does.
  const others = deps.tracked().filter(({ pending, transfer }) => pending.transferID !== t.id
    && (pending.transferID > t.id || (transfer !== undefined && isRunning(transfer))));
  const sameTitle = (o: PendingTransfer) => o.tmdbID === p.tmdbID && o.kind === p.kind;
  if (others.some(({ pending, transfer }) => pending.transferID > t.id && sameTitle(pending) && !transfer?.file_id && !(transfer && isFailed(transfer)))) return wait;
  const newer = others.flatMap(({ transfer }) => (transfer?.file_id ? [transfer.file_id] : []));

  let listed = newVideos.get(t.id);
  if (!listed) {
    try {
      listed = await readNewVideos(deps.putio, t.file_id);
    } catch {
      return wait;
    }
    newVideos.set(t.id, listed);
  }
  if (!listed.length) return nothing;
  const entries = deps.entries();
  const known = new Set(entries.map((e) => e.id));
  if (!listed.every((id) => known.has(id))) {
    // The library was read before the download finished: read it again, and act once it shows the new files.
    // Not after a switch to another account: the old client would read the old account into the new one's library.
    if (!deps.stillCurrent()) return wait;
    if (!refreshAsked.has(t.id)) { refreshAsked.add(t.id); deps.refresh(); }
    return wait;
  }
  const base = deps.places();
  const places: CopyPlaces = {
    ...base,
    keep: [...(base.keep ?? []), t.file_id, ...(t.save_parent_id ? [t.save_parent_id] : [])],
    newer: [...(base.newer ?? []), ...newer],
  };
  // Anything the library shows inside the new download is new too (an extra matched as the movie is no old copy).
  const inside = entries.filter((e) => e.id === t.file_id || isInside(e.parentID, t.file_id!, places.parents)).map((e) => e.id);
  const copies = oldCopies([...new Set([...listed, ...inside])], coverageOf(p), entries, deps.playingFileID(), places);
  // Signed out or into another account meanwhile: nothing is done for this one now.
  if (!deps.stillCurrent()) return wait;
  if (!copies.length) return nothing;
  markReplaced(deps.account, t.id, followed);

  const groups = new Map<number, typeof copies>();
  for (const c of copies) groups.set(c.deleteID, [...(groups.get(c.deleteID) ?? []), c]);
  let replaced = 0;
  for (const [deleteID, group] of groups) {
    if (!deps.stillCurrent()) break;
    // A whole download goes only when put.io, read now, shows nothing else in it; else its old files go one by one.
    const whole = group[0].wholeDownload && await holdsOnly(deps.putio, deleteID, group.map((c) => c.fileID));
    const removals = whole ? [{ id: deleteID, files: group }] : group.map((c) => ({ id: c.fileID, files: [c] }));
    for (const removal of removals) {
      // Checked again right before deleting: the account, and the file the player has open now.
      if (!deps.stillCurrent()) break;
      const playing = deps.playingFileID();
      if (removal.files.some((c) => c.fileID === playing)) continue;
      removal.files.forEach((c) => deps.carry(c.fileID, c.newFileID));
      try {
        await deps.putio.deleteFiles([removal.id]);
      } catch (error) {
        console.warn(`Keep one version: couldn't delete the old version ${removal.id}`, error);
        continue;
      }
      deps.forget(removal.files.map((c) => c.fileID));
      replaced += 1;
    }
  }
  return { step: "done", replaced };
}

/** For finished downloads the app sent (checked genuine), oldest first: once the new version is in the library, its
 * old copies go to put.io's Trash, each transfer once. Errors are logged and change nothing else. Returns how many old
 * copies went (one toast says so). */
export async function replaceOldVersions(items: { transfer: PutioTransfer; pending: PendingTransfer }[], deps: ReplaceDeps): Promise<number> {
  const handled = new Set(versionsReplaced(deps.account));
  const todo = items.filter(({ transfer }) => !handled.has(transfer.id) && !replacing.has(transfer.id))
    .sort((a, b) => a.transfer.id - b.transfer.id);
  todo.forEach(({ transfer }) => replacing.add(transfer.id));
  let replaced = 0;
  for (const { transfer, pending } of todo) {
    try {
      const followed = new Set(deps.tracked().map((x) => x.pending.transferID));
      const result = await handle(transfer, pending, deps, followed);
      if (result.step === "done") {
        markReplaced(deps.account, transfer.id, followed);
        newVideos.delete(transfer.id);
        waitingSince.delete(transfer.id);
      }
      replaced += result.replaced;
    } catch (error) {
      console.warn(`Keep one version: couldn't look at transfer ${transfer.id}`, error);
    } finally {
      replacing.delete(transfer.id);
    }
  }
  if (replaced > 0 && deps.stillCurrent()) {
    deps.sendPositions();
    deps.toast(replacedMessage);
  }
  return replaced;
}
