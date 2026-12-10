import { keys, readJSON, writeJSON, writeString } from "../storage";

export type IntroCacheEntry = { start: number; end: number } | "none";
export interface IntroCacheStore { fresh(key: string, now: number): IntroCacheEntry | undefined; store(entry: IntroCacheEntry, key: string, now: number): void }
export type StoredIntroTimes = Record<string, { at: number; start?: number; end?: number }>;
export const FOUND_KEEP_MS = 30 * 86_400_000, NONE_KEEP_MS = 3 * 86_400_000;
export const introKey = (show: number, season: number, episode: number) => `${show}-s${season}-e${episode}`;

const keepFor = (e: { start?: number; end?: number }) => (e.start !== undefined && e.end !== undefined ? FOUND_KEEP_MS : NONE_KEEP_MS);
const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Stored data is not trusted: anything but an object of well-formed entries reads as empty, bad entries are dropped. */
export function cleanStored(raw: unknown): StoredIntroTimes {
  const out: StoredIntroTimes = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [key, e] of Object.entries(raw)) {
    if (key === "__proto__" || typeof e !== "object" || e === null || Array.isArray(e)) continue;
    const { at, start, end } = e as Record<string, unknown>;
    if (!num(at)) continue;
    if (start === undefined && end === undefined) out[key] = { at };
    else if (num(start) && num(end)) out[key] = end > start ? { at, start, end } : { at };
  }
  return out;
}

export function introCache(io: { read(): StoredIntroTimes; write(v: StoredIntroTimes): void } = {
  read: () => cleanStored(readJSON<unknown>(keys.introTimes, {})),
  write: (v) => writeJSON(keys.introTimes, v),
}): IntroCacheStore {
  return {
    fresh(key, now) {
      const e = cleanStored(io.read())[key];
      if (!e) return undefined;
      if (now - e.at >= keepFor(e)) return undefined;
      return e.start !== undefined && e.end !== undefined ? { start: e.start, end: e.end } : "none";
    },
    store(entry, key, now) {
      const kept: StoredIntroTimes = {};
      for (const [k, e] of Object.entries(cleanStored(io.read()))) if (now - e.at < keepFor(e)) kept[k] = e;
      kept[key] = entry === "none" ? { at: now } : { at: now, start: entry.start, end: entry.end };
      io.write(kept);
    },
  };
}

export const browserIntroCache = introCache();

export function memoryIntroCache(): IntroCacheStore {
  let data: StoredIntroTimes = {};
  return introCache({ read: () => data, write: (v) => { data = v; } });
}

/** Sign-out: the keys are the episodes played, so they go with the account. */
export function clearIntroTimes(): void {
  writeString(keys.introTimes, null);
}
