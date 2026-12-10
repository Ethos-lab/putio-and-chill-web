/** Per show, how long before the end the credits start, learned in this browser (native CreditsMemory). */
import { keys, readJSON, writeJSON, writeString } from "../storage";
import { MAXIMUM_LEARNED } from "./credits";

const KEEP = 6, MINIMUM_LENGTH = 10, MAXIMUM_LENGTH = 150, MAXIMUM_SHARE = 0.05;
const kept = (l: number) => Number.isFinite(l) && l >= MINIMUM_LENGTH && l <= MAXIMUM_LENGTH;
/** Stored data is not trusted: anything but an object of arrays reads as empty, a non-array show as no samples. */
function load(): Record<string, number[]> {
  const raw: unknown = readJSON<unknown>(keys.creditsSamples, {});
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, number[]> = {};
  for (const [show, list] of Object.entries(raw)) if (Array.isArray(list)) out[show] = list.filter((n): n is number => typeof n === "number");
  return out;
}

/** The median of the last samples for the show, once there are at least two; undefined over 3 minutes. */
export function learnedLength(showTMDBID: number): number | undefined {
  const list = (load()[showTMDBID] ?? []).filter(kept);
  if (list.length < 2) return undefined;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return median <= MAXIMUM_LEARNED ? median : undefined;
}

/** Notes that the credits started at `position` of `duration`; ignored unless that is 10 s to
 * min(5% of the running time, 150 s) before the end. */
export function recordCreditsSample(showTMDBID: number, position: number, duration: number): void {
  if (!Number.isFinite(duration) || !Number.isFinite(position) || duration <= 0) return;
  const length = duration - position;
  if (length < MINIMUM_LENGTH || length > Math.min(duration * MAXIMUM_SHARE, MAXIMUM_LENGTH)) return;
  const all = load();
  all[showTMDBID] = [...(all[showTMDBID] ?? []), length].slice(-KEEP);
  writeJSON(keys.creditsSamples, all);
}

/** Sign-out: the keys are the shows watched, so they go with the account. */
export function clearCreditsSamples(): void {
  writeString(keys.creditsSamples, null);
}
