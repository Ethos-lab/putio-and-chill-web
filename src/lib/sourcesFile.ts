/** The user's search-sources.json, read from the top folder of their put.io and kept (last good copy) in this
 * browser so searches work while put.io is slow or down. Port of the native SourcesFileLoader. Module-level state,
 * as settings.ts: read it with useSearchSources(), outside React sourcesStatus(). */
import { useSyncExternalStore } from "react";
import { decodeSourcesFile, SourcesFileError, type SourcesFile } from "../api/sources/recipes/sourcesFile";
import { keys, readJSON, writeJSON, writeString } from "./storage";
import { lookupSourcesFile, SourcesLookupError, sourcesVersion } from "./sourcesFileLookup";

export type SourcesStatus =
  | { state: "unknown" }
  | { state: "none"; readAt: number }
  | { state: "loaded"; file: SourcesFile; version: string; readAt: number; error?: { message: string; line?: number } }
  | { state: "error"; message: string; line?: number; readAt: number };

/** How often coming back to the tab reads the file again. */
const REFRESH_MS = 3_600_000;

interface Cached { text: string; version: string; readAt: number; /** Which put.io account it belongs to (accountKey). */ account?: string }

/** A short SHA-256 prefix of the token: tells accounts apart without keeping the token. */
async function accountKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest).slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromCache(): SourcesStatus {
  const cached = readJSON<Partial<Cached> | null>(keys.sourcesFile, null);
  if (!cached || typeof cached.text !== "string" || typeof cached.version !== "string") return { state: "unknown" };
  try {
    return { state: "loaded", file: decodeSourcesFile(cached.text), version: cached.version, readAt: Number(cached.readAt) || 0 };
  } catch {
    return { state: "unknown" };
  }
}

let status: SourcesStatus = fromCache();
/** The account the copy in use was read for; unknown for a copy saved before accounts were tracked. */
let account: string | undefined = readJSON<Partial<Cached> | null>(keys.sourcesFile, null)?.account;
let lastAttempt: number | undefined;
let loading = false;
/** Bumped by clearSourcesFile so a read that was under way for the old account is dropped. */
let epoch = 0;
const listeners = new Set<() => void>();

function set(next: SourcesStatus) {
  status = next;
  listeners.forEach((l) => l());
}

export const sourcesStatus = (): SourcesStatus => status;
export const sourcesVersionHeader = (): string | undefined => (status.state === "loaded" ? status.version : undefined);

export function useSearchSources(): SourcesStatus {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => status);
}

/** put.io's answers must not come from the browser's HTTP cache. (The shared lookup can't set this itself: Workers
 * reject the option.) */
const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });
const browserLookup: typeof lookupSourcesFile = (token) => lookupSourcesFile(token, noStoreFetch);

const messageOf = (error: unknown) => (error instanceof SourcesLookupError || error instanceof Error ? error.message : "put.io couldn't be read.");

/** Reads now. `force` ignores the hourly limit (Reload). Never throws; failures land in the status. */
export async function reloadSourcesFile(token: string, options: { force?: boolean; lookup?: typeof lookupSourcesFile } = {}): Promise<SourcesStatus> {
  const requestedIn = epoch;
  const key = await accountKey(token);
  if (epoch !== requestedIn) return status;
  // Another put.io account: nothing of the old one stays in use.
  if (account !== undefined && account !== key) clearSourcesFile();
  account = key;
  const now = Date.now();
  if (loading || (!options.force && lastAttempt !== undefined && now - lastAttempt < REFRESH_MS)) return status;
  loading = true;
  lastAttempt = now;
  const startedIn = epoch;
  try {
    let found;
    try {
      found = await (options.lookup ?? browserLookup)(token);
      if (epoch !== startedIn) return status;
    } catch (error) {
      if (epoch !== startedIn) return status;
      // What was loaded stays in use; only with nothing loaded is there something to show.
      if (status.state !== "loaded") set({ state: "error", message: messageOf(error), readAt: now });
      return status;
    }
    if (!found) {
      writeString(keys.sourcesFile, null);
      set({ state: "none", readAt: now });
      return status;
    }
    const version = sourcesVersion(found);
    try {
      const file = decodeSourcesFile(found.text);
      writeJSON(keys.sourcesFile, { text: found.text, version, readAt: now, account: key } satisfies Cached);
      set({ state: "loaded", file, version, readAt: now });
    } catch (error) {
      const message = error instanceof Error ? error.message : "search-sources.json couldn't be read.";
      const line = error instanceof SourcesFileError ? error.line : undefined;
      set(status.state === "loaded" ? { ...status, error: { message, line } } : { state: "error", message, line, readAt: now });
    }
    return status;
  } finally {
    // A read from before a sign-out must not end a newer one's "loading".
    if (epoch === startedIn) loading = false;
  }
}

/** Starts reading at sign-in and launch, and when the tab becomes visible at most once an hour; returns a stop
 * function. */
export function startSourcesFileLoader(token: () => string | undefined): () => void {
  const read = (force: boolean) => {
    const t = token();
    if (t) void reloadSourcesFile(t, { force });
  };
  read(false);
  const onVisible = () => { if (document.visibilityState === "visible") read(false); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  return () => { if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible); };
}

/** Sign-out: another account must never see this one's sources. */
export function clearSourcesFile(): void {
  writeString(keys.sourcesFile, null);
  lastAttempt = undefined;
  epoch += 1;
  loading = false;
  account = undefined;
  set({ state: "unknown" });
}
