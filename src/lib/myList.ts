/** My List: the person's saved titles, kept as dated changes (a save or a removal per title, newest first) so a
 * profile merges them per title and a removal on another device isn't undone (native `MyListLog`). The plain list
 * of earlier builds (`pc.mylist.v1`) is read once, as saves long ago in its order. */
import type { CatalogItem } from "../api/tmdb";
import { mergeChanges, savedTitleID, savedTitles, untrackedChanges } from "./profiles/logs";
import type { MyListChange, SavedTitle } from "./profiles/profileFile";
import { keys, readJSON, writeString } from "./storage";

let changes: MyListChange[] | undefined;
let items: { from: MyListChange[]; items: CatalogItem[] } | undefined;
const listeners = new Set<() => void>();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A title as the profile file keeps it: what's needed to show and open it. */
function savedTitle(v: unknown): SavedTitle | undefined {
  if (!isObject(v) || typeof v.tmdbID !== "number" || typeof v.title !== "string") return undefined;
  if (v.kind !== "movie" && v.kind !== "tv" && v.kind !== "person") return undefined;
  const title: SavedTitle = { tmdbID: v.tmdbID, kind: v.kind, title: v.title };
  if (typeof v.posterPath === "string") title.posterPath = v.posterPath;
  if (typeof v.backdropPath === "string") title.backdropPath = v.backdropPath;
  if (typeof v.year === "number") title.year = v.year;
  return title;
}

const itemOf = (t: SavedTitle): CatalogItem => ({ ...t, kind: t.kind as CatalogItem["kind"] });

/** An earlier build's list (newest first) as saves long ago, in its order. */
export function changesFromOldList(old: unknown): MyListChange[] {
  if (!Array.isArray(old)) return [];
  return untrackedChanges(old.map(savedTitle).filter((t): t is SavedTitle => t !== undefined), []);
}

function readLog(raw: unknown): MyListChange[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c): MyListChange[] => {
    const title = isObject(c) ? savedTitle(c.title) : undefined;
    return title && isObject(c) && typeof c.at === "number" && typeof c.removed === "boolean" ? [{ title, at: c.at, removed: c.removed }] : [];
  });
}

function load(): MyListChange[] {
  const log = readJSON<unknown>(keys.myListLog, null);
  if (log !== null) return readLog(log);
  const old = readJSON<unknown>(keys.myList, null);
  if (old === null) return [];
  const moved = changesFromOldList(old);
  // The old list goes only once its log is saved.
  if (writeString(keys.myListLog, JSON.stringify(moved))) writeString(keys.myList, null);
  return moved;
}

/** Every change, newest first (the same array until one is made). */
export function myListChanges(): MyListChange[] {
  changes ??= load();
  return changes;
}

/** The saved titles, newest first (the same array until a change). People aren't titles to open here. */
export function myListItems(): CatalogItem[] {
  const log = myListChanges();
  if (items?.from !== log) items = { from: log, items: savedTitles(log).filter((t) => t.kind !== "person").map(itemOf) };
  return items.items;
}

function set(next: MyListChange[]) {
  changes = next;
  writeString(keys.myListLog, JSON.stringify(next));
  listeners.forEach((l) => l());
}

/** Saves the title, or removes it when it's saved: a change dated `now` (after the title's last one). */
export function toggleMyList(item: CatalogItem, now: number = Date.now()): void {
  const log = myListChanges();
  const title = savedTitle(item)!;
  const id = savedTitleID(title);
  const last = log.find((c) => savedTitleID(c.title) === id);
  const change: MyListChange = { title, at: last && last.at >= now ? last.at + 1 : now, removed: last?.removed === false };
  set(mergeChanges(log, [change], now));
}

/** A profile's changes put in place of this browser's. */
export function replaceMyList(next: MyListChange[]): void {
  set(next.map((c) => ({ ...c, title: { ...c.title } })));
}

/** Forgets the list, an earlier build's included (sign-out). */
export function clearMyList(): void {
  writeString(keys.myList, null);
  set([]);
}

export function subscribeMyList(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
