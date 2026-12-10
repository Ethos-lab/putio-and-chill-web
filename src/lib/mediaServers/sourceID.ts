/** Ids of media-server entries, as native's SourceID: a hash of the source's own key for the item, always negative so
 * it never meets a put.io file id. The web keeps a safe-integer form (`webIDOf`); the native digits go into profile
 * files (sourceKeys.ts). */
import { sourceKeys } from "./sourceKeys";

export type SourceKey = string;

export const jellyfinItemKey = (serverID: string, itemID: string) => `jf:${serverID}:${itemID}`;
export const plexItemKey = (serverID: string, ratingKey: string) => `px:${serverID}:${ratingKey}`;
export const webdavItemKey = (sourceID: string, path: string) => `dav:${sourceID}:${path}`;
export const folderItemKey = (sourceID: string, relativePath: string) => `dir:${sourceID}:${relativePath.normalize("NFC")}`;

const INT64_MIN = -(1n << 63n);

export async function nativeSourceID(itemKey: string): Promise<bigint> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(itemKey)));
  let value = 0n;
  for (let i = 0; i < 8; i++) value = (value << 8n) | BigInt(digest[i]!);
  let signed = BigInt.asIntN(64, value | (1n << 63n));
  if (signed === INT64_MIN) signed += 1n;
  return signed;
}

/** Arithmetic shift: −2⁵² ≤ id ≤ −1, exact, and the same for the same native id everywhere. */
export const webIDOf = (native: bigint): number => Number(native >> 11n);

export async function sourceEntryID(itemKey: string): Promise<{ id: number; fileKey: string }> {
  const native = await nativeSourceID(itemKey);
  const id = webIDOf(native);
  const fileKey = native.toString();
  sourceKeys.remember(id, fileKey);
  return { id, fileKey };
}

/** sourceEntryID for many item keys (one source refresh), in order; the native digits are written to storage once. */
export async function sourceEntryIDs(itemKeys: readonly string[]): Promise<{ id: number; fileKey: string }[]> {
  const natives = await Promise.all(itemKeys.map(nativeSourceID));
  const out = natives.map((native) => ({ id: webIDOf(native), fileKey: native.toString() }));
  sourceKeys.rememberAll(out.map((e) => [e.id, e.fileKey] as const));
  return out;
}

export const isPutioID = (id: number): boolean => id >= 0;
