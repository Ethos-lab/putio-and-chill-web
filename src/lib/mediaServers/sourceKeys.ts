/** Which native 64-bit id each media-server web id stands for, so profile files keep native's exact digits. Learned
 * from every source entry read and every native id a profile file holds; never cleared (hashes of item keys only).
 * Shared by every tab through storage: a write merges with what is there, and an unknown id is looked up there. */
import { keys, readJSON, writeJSON } from "../storage";

const INT64_MIN = -(1n << 63n);
const INTEGER = /^[+-]?\d{1,20}$/;

export class SourceKeys {
  private map: Record<string, string> = {};
  constructor(private readonly storageKey: string = keys.sourceKeys) {
    this.reload();
  }

  /** Reads the map from storage again (other tabs' ids too). */
  reload(): void {
    this.map = readJSON<Record<string, string>>(this.storageKey, {});
  }

  remember(webID: number, digits: string): void {
    if (this.map[String(webID)] === digits) return;
    // Merge with storage first, so ids another tab learned since this one loaded stay.
    this.map = { ...this.map, ...readJSON<Record<string, string>>(this.storageKey, {}), [String(webID)]: digits };
    writeJSON(this.storageKey, this.map);
  }

  fileKey(id: number): string {
    if (id >= 0) return String(id);
    if (this.map[String(id)] === undefined) this.reload();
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
}

export const sourceKeys = new SourceKeys();

/** Reads the shared map from storage again: for tests, after they replace localStorage. */
export const resetSourceKeys = (): void => sourceKeys.reload();
