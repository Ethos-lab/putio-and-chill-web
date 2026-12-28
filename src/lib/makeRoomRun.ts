/** Making room on put.io, against put.io (the native apps' RoomKeeper / RoomSession): reads what could go, deletes
 * exactly what was picked, and, when put.io still counts the deleted items in its Trash, removes exactly those from the
 * Trash too (the one question says so). The whole Trash is never emptied. */
import { isFolder, isVideo, type PutioClient, type PutioFile } from "../api/putio";
import type { CatalogItem, MediaKind } from "../api/tmdb";
import { bytes } from "./format";
import type { LibraryEntry } from "./library";
import { availableToFree, chosen, isSkippedFolder, myListKey, planRoom, requiredSpace, type RoomPlan, type RoomTarget } from "./makeRoom";
import { defaultFolders, sameName } from "./folders";
import { userMessage } from "./getReasons";
import { madeRoomText } from "./makeRoomText";

export type RoomPutio = Pick<PutioClient, "account" | "list" | "deleteFiles" | "trash" | "deleteFromTrash">;

/** A download that doesn't fit, with what could be deleted to make room for it. */
export interface RoomOffer {
  /** What's being got: "Dune: Part Two", "Severance · Season 2". */
  title: string;
  size: number;
  /** put.io's free space when it was checked. */
  avail: number;
  /** Undefined when making room is turned off in Settings. */
  plan?: RoomPlan;
  /** Several downloads tried again ("3 downloads"), or one: Delete & Retry instead of Delete & Get. */
  retrying?: number;
  /** Making room without asking went wrong: what happened, shown instead of the question. */
  failure?: string;
}

export const neededFor = (offer: Pick<RoomOffer, "size" | "avail">) => Math.max(requiredSpace(offer.size) - offer.avail, 0);
export const canMakeRoom = (offer: RoomOffer) => Boolean(offer.plan && availableToFree(offer.plan) >= offer.plan.needed && offer.plan.needed > 0);
export const offerMessage = (offer: RoomOffer) => `${offer.title} ${(offer.retrying ?? 1) > 1 ? "need" : "needs"} ${bytes(offer.size)}, you have ${bytes(Math.max(offer.avail, 0))} free.`;

/** Why nothing is offered for deleting, when nothing is. */
export function offerExplanation(offer: RoomOffer): string | undefined {
  if (!offer.plan) return "Free up space in put.io, or let Arcana make room (Settings → Smart Get).";
  if (canMakeRoom(offer)) return undefined;
  if (!offer.plan.candidates.length) return "Nothing in Movies or TV Series can go: what's left is being watched, on My List, or what you're getting.";
  return `Deleting everything that can go in Movies and TV Series would free only ${bytes(availableToFree(offer.plan))}. Nothing was deleted.`;
}

export function offerTitle(title: string, kind: MediaKind, season?: number, episode?: number): string {
  if (season !== undefined && episode !== undefined) return `${title} · S${season} E${episode}`;
  if (season !== undefined && kind === "tv") return `${title} · Season ${season}`;
  return title;
}

/** put.io's free space, read fresh; undefined when put.io doesn't say. */
export async function freeSpace(putio: Pick<PutioClient, "account">): Promise<number | undefined> {
  try {
    return (await putio.account()).disk?.avail;
  } catch {
    return undefined;
  }
}

/** The top-level Movies and TV Series folders and every folder inside them (read fresh from put.io). */
export async function readRoomFolders(putio: Pick<PutioClient, "list">, topLevel: string[] = [defaultFolders.movies, defaultFolders.tv]): Promise<PutioFile[]> {
  const top = (await putio.list(0)).files.filter((f) => isFolder(f) && topLevel.some((n) => sameName(n, f.name)));
  const found: PutioFile[] = top.map((f) => ({ ...f, parent_id: 0 }));
  let queue = top.map((f) => f.id);
  let read = 0;
  while (queue.length && read < 2000) {
    const batch = queue.splice(0, 6);
    read += batch.length;
    const lists = await Promise.all(batch.map((id) => putio.list(id).catch(() => ({ files: [] as PutioFile[] }))));
    lists.forEach((list, i) => {
      for (const f of list.files.filter(isFolder)) {
        found.push({ ...f, parent_id: f.parent_id ?? batch[i] });
        if (!isSkippedFolder(f.name)) queue.push(f.id);
      }
    });
    queue = [...new Set(queue)];
  }
  return found;
}

export interface PlanInputs {
  entries: LibraryEntry[];
  isWatched: (fileID: number) => boolean;
  resumeSeconds: (entry: LibraryEntry) => number;
  myList: CatalogItem[];
  target?: RoomTarget;
  otherTargets?: RoomTarget[];
  /** Folders running downloads save into. */
  busyFolders?: number[];
  /** When a file was last watched (ms; LibraryIndex.lastSeen): the order goes longest unseen first. */
  lastSeen: (fileID: number) => number | undefined;
  /** The file playing now (its download is kept). */
  playingFileID?: number;
}

/** What could go to free `needed` bytes. */
export async function planFor(putio: Pick<PutioClient, "list">, needed: number, inputs: PlanInputs): Promise<RoomPlan> {
  const folders = await readRoomFolders(putio);
  return planRoom(needed, inputs.entries, folders, {
    watched: new Set(inputs.entries.filter((e) => inputs.isWatched(e.id)).map((e) => e.id)),
    positions: new Map(inputs.entries.map((e) => [e.id, inputs.resumeSeconds(e)])),
    myList: new Set(inputs.myList.map((i) => myListKey(i.kind, i.tmdbID))),
    target: inputs.target,
    otherTargets: inputs.otherTargets,
    busyFolders: new Set(inputs.busyFolders ?? []),
    lastSeen: new Map(inputs.entries.flatMap((e) => { const t = inputs.lastSeen(e.id); return t === undefined ? [] : [[e.id, t] as const]; })),
    playing: inputs.playingFileID,
  });
}

/** Whether every video in the folder (at any depth) is one the plan counted. A folder put.io can't list fails. */
export async function holdsOnly(putio: Pick<PutioClient, "list">, folderID: number, known: number[]): Promise<boolean> {
  const allowed = new Set(known);
  const queue = [folderID];
  let listed = 0;
  while (queue.length) {
    if (++listed > 200) return false;
    let files: PutioFile[];
    try {
      files = (await putio.list(queue.pop()!)).files;
    } catch {
      return false;
    }
    for (const f of files) {
      if (isFolder(f)) { if (!isSkippedFolder(f.name)) queue.push(f.id); } else if (isVideo(f) && !/\bsample\b/i.test(f.name) && !allowed.has(f.id)) return false;
    }
  }
  return true;
}

export interface RoomResult {
  /** put.io has the room (send the download), or why it doesn't. */
  kind: "ready" | "failed";
  message?: string;
  /** What was deleted (in put.io's Trash or gone). */
  titles: string[];
  freed: number;
  /** The library's videos that went. */
  forgotten: number[];
}

const BATCH = 20;
/** How long put.io gets to count the space as free before it's asked once more. */
const SETTLE_MS = 2000;

/** Deletes exactly the picked candidates (after checking each folder still holds only what the library knew), then
 * checks put.io's free space against `required`. When it still counts what went, exactly those items are removed from
 * its Trash (nothing else there is touched). `onStep` says what it's doing. */
export async function makeRoomOnPutio(
  putio: RoomPutio, plan: RoomPlan, selection: ReadonlySet<number>, required: number, title: string,
  { onStep = () => {}, settleMs = SETTLE_MS }: { onStep?: (text: string) => void; settleMs?: number } = {},
): Promise<RoomResult> {
  const picked = chosen(plan, selection);
  const deleted: typeof picked = [];
  const result = (kind: RoomResult["kind"], message?: string): RoomResult =>
    ({ kind, message, titles: deleted.map((c) => c.title), freed: deleted.reduce((sum, c) => sum + c.size, 0), forgotten: deleted.flatMap((c) => c.fileIDs) });

  onStep("Checking…");
  for (const c of picked.filter((c) => c.isFolder)) {
    if (!(await holdsOnly(putio, c.id, c.fileIDs))) {
      return result("failed", `“${c.name}” changed since the library was last read. Nothing was deleted. Update the library and try again.`);
    }
  }
  onStep("Deleting…");
  for (let i = 0; i < picked.length; i += BATCH) {
    const batch = picked.slice(i, i + BATCH);
    try {
      await putio.deleteFiles(batch.map((c) => c.id));
      deleted.push(...batch);
    } catch {
      return result("failed", `put.io stopped answering after ${deleted.length} of ${picked.length} deletions. ${title} wasn't sent.`);
    }
  }

  let avail: number | undefined;
  // Asked twice: put.io can take a moment to count what was deleted. Not answering: let the download try (put.io decides).
  const hasRoom = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, settleMs));
      avail = await freeSpace(putio);
      if (avail === undefined || avail >= required) return true;
    }
    return false;
  };
  onStep("Checking free space…");
  if (await hasRoom()) return result("ready");
  const gone = new Set(deleted.map((c) => c.id));
  const ids = ((await putio.trash().catch(() => undefined))?.files ?? []).map((f) => f.id).filter((id) => gone.has(id));
  if (ids.length) {
    onStep("Deleting from Trash…");
    for (let i = 0; i < ids.length; i += BATCH) {
      try {
        await putio.deleteFromTrash(ids.slice(i, i + BATCH));
      } catch {
        return result("failed", `Couldn't delete them from put.io's Trash, where they still use space. ${title} wasn't sent.`);
      }
    }
    if (await hasRoom()) return result("ready");
  }
  return result("failed", `Deleted ${bytes(result("failed").freed)}, but put.io still shows only ${bytes(avail ?? 0)} free, so ${title} wasn't sent. Try again in a few minutes.`);
}

/** Room being made without asking, one download at a time (two would plan to delete the same thing). */
let making: Promise<unknown> = Promise.resolve();

/** Makes the room without asking, then runs `run` (the send or retry). `again` reads the offer afresh: the download
 * before this one may have made (or used) room meanwhile. "ask" hands back an offer for the dialog: it says what went
 * wrong, or that nothing more can go. Throws, saying what was deleted, when `run` fails. */
export function makeRoomWithoutAsking(deps: {
  again: () => Promise<RoomOffer | undefined>;
  make: (offer: RoomOffer & { plan: RoomPlan }) => Promise<RoomResult>;
  /** Something was deleted (also when there's still no room). */
  onDeleted: (result: RoomResult) => void;
  run: () => Promise<unknown>;
}): Promise<{ kind: "done"; note: string } | { kind: "ask"; offer: RoomOffer }> {
  const mine = making.then(async () => {
    const offer = await deps.again();
    if (!offer) {
      await deps.run();
      return { kind: "done" as const, note: "" };
    }
    if (!offer.plan || !canMakeRoom(offer)) return { kind: "ask" as const, offer };
    const result = await deps.make({ ...offer, plan: offer.plan });
    if (result.titles.length) deps.onDeleted(result);
    if (result.kind === "failed") return { kind: "ask" as const, offer: { ...offer, failure: result.message } };
    const went = madeRoomText(result.titles, result.freed);
    try {
      await deps.run();
    } catch (error) {
      throw new Error(`${went}, but couldn't send ${offer.title} to put.io. ${userMessage(error)}`);
    }
    return { kind: "done" as const, note: `${went} · Getting ${offer.title}` };
  });
  making = mine.catch(() => {});
  return mine;
}
