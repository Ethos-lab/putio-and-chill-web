/** Which native 64-bit id each media-server web id stands for, so profile files keep native's exact digits. Learned
 * from every source entry read and every big id a profile file holds; never cleared (hashes of item keys only). */
import { keys, readJSON, writeJSON } from "../storage";

const INT64_MIN = -(1n << 63n);
const INTEGER = /^[+-]?\d{1,20}$/;

export class SourceKeys {
  private map: Record<string, string>;
  constructor(private readonly storageKey: string = keys.sourceKeys) {
    this.map = readJSON<Record<string, string>>(storageKey, {});
  }

  remember(webID: number, digits: string): void {
    if (this.map[String(webID)] === digits) return;
    this.map[String(webID)] = digits;
    writeJSON(this.storageKey, this.map);
  }

  fileKey(id: number): string {
    return id < 0 ? this.map[String(id)] ?? String(id) : String(id);
  }

  idOf(digits: string): number | undefined {
    if (!INTEGER.test(digits)) return undefined;
    const n = Number(digits);
    if (Number.isSafeInteger(n)) return n;
    const big = BigInt(digits);
    if (big >= 0n || big < INT64_MIN) return undefined;
    const id = Number(big >> 11n);
    this.remember(id, big.toString());
    return id;
  }
}

export const sourceKeys = new SourceKeys();
