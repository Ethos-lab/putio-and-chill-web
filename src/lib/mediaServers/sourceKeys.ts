/** Which native 64-bit id each media-server web id stands for, so profile files keep native's exact digits. Learned
 * from every source entry read and every native id a profile file holds; never cleared (hashes of item keys only).
 *
 * Ids are learned in memory and written in batches: one read, merge and write of storage per batch (a library walk of
 * 20 000 entries writes once). `remember` writes a moment later; `rememberAll` and `flush` write right away. Storage is
 * shared by every tab: a write merges with what is there, and an id this tab doesn't know is looked up there. */
import { keys, readJSON, writeJSON } from "../storage";

const INT64_MIN = -(1n << 63n);
const INTEGER = /^[+-]?\d{1,20}$/;

/** The stored map: web id → digits (anything else in storage reads as none). */
function readStored(storageKey: string): Record<string, string> {
  const raw = readJSON<unknown>(storageKey, {});
  const out: Record<string, string> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string") out[k] = v;
  return out;
}

export class SourceKeys {
  private map: Record<string, string> = {};
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly storageKey: string = keys.sourceKeys) {
    this.reload();
  }

  /** Replaces the map with storage's, dropping what isn't written yet (for resetSourceKeys). */
  reload(): void {
    this.cancelFlush();
    this.dirty = false;
    this.map = readStored(this.storageKey);
  }

  /** Learns one id; storage is written a moment later, with every id learned meanwhile. */
  remember(webID: number, digits: string): void {
    if (!this.learn(webID, digits)) return;
    this.timer ??= setTimeout(() => { this.timer = undefined; this.flush(); }, 0);
  }

  /** Learns many ids (one source refresh) and writes storage once. */
  rememberAll(entries: Iterable<readonly [webID: number, digits: string]>): void {
    for (const [webID, digits] of entries) this.learn(webID, digits);
    this.flush();
  }

  /** Writes what isn't written yet: storage's map merged with this tab's, in one read and one write. */
  flush(): void {
    this.cancelFlush();
    if (!this.dirty) return;
    this.dirty = false;
    this.mergeStored();
    writeJSON(this.storageKey, this.map);
  }

  fileKey(id: number): string {
    if (id >= 0) return String(id);
    if (this.map[String(id)] === undefined) this.mergeStored();
    return this.map[String(id)] ?? String(id);
  }

  /** put.io ids (≥ 0, safe) as they are. Every negative number is a native media-server id (put.io's never are), so it
   * becomes `native >> 11` whether it is big or small, and its digits are kept. */
  idOf(digits: string): number | undefined {
    if (!INTEGER.test(digits)) return undefined;
    const big = BigInt(digits);
    if (big >= 0n) {
      const n = Number(big);
      return Number.isSafeInteger(n) ? n : undefined;
    }
    if (big < INT64_MIN) return undefined;
    const id = Number(big >> 11n);
    this.remember(id, big.toString());
    return id;
  }

  /** False when it was already known. */
  private learn(webID: number, digits: string): boolean {
    const key = String(webID);
    if (this.map[key] === digits) return false;
    this.map[key] = digits;
    this.dirty = true;
    return true;
  }

  /** Adds what storage has (other tabs' ids); never takes away what this tab learned, even when storage is blocked,
   * full or lost it. */
  private mergeStored(): void {
    for (const [k, v] of Object.entries(readStored(this.storageKey))) if (this.map[k] === undefined) this.map[k] = v;
  }

  private cancelFlush(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

export const sourceKeys = new SourceKeys();

/** Reads the shared map from storage again: for tests, after they replace localStorage. */
export const resetSourceKeys = (): void => sourceKeys.reload();
