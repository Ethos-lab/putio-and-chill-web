/** The person's recent searches, newest first (at most 8), in this browser. A search made here is stamped
 * (lib/personChanges.ts) so it goes into their profile. */
import { stampChange } from "./personChanges";
import { keys, readJSON, writeJSON } from "./storage";

const LIMIT = 8;
let current: string[] | undefined;
const listeners = new Set<() => void>();

function read(): string[] {
  const saved = readJSON<unknown>(keys.recentSearches, []);
  return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === "string") : [];
}

/** The same array until the list changes. */
export function recentSearches(): string[] {
  current ??= read();
  return current;
}

function set(list: string[]) {
  current = list;
  writeJSON(keys.recentSearches, list);
  listeners.forEach((l) => l());
}

/** A search made here goes first (once). */
export function noteSearch(query: string): void {
  const q = query.trim();
  if (!q) return;
  const list = recentSearches();
  if (list[0] === q) return;
  set([q, ...list.filter((r) => r !== q)].slice(0, LIMIT));
  stampChange("searches");
}

/** A profile's searches put in place: not a search made here, so nothing is stamped. Kept whole (native keeps 10);
 * the next search here keeps 8. */
export function replaceRecentSearches(list: string[]): void {
  set([...list]);
}

export function subscribeRecentSearches(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
