/** Which profile the browser holds, of which account (`pc.profile.applied.v1`): kept small and apart from the
 * controller so the first page load can fail closed for a Kids profile before the profile code is loaded. */
import { browserKeyValue, type KeyValue } from "./keyValue";

export interface AppliedRecord { account: string; id: string; isMain: boolean; isKids: boolean }
export const APPLIED_KEY = "pc.profile.applied.v1";

export function readApplied(kv: KeyValue = browserKeyValue): AppliedRecord | undefined {
  try {
    const parsed: unknown = JSON.parse(kv.read(APPLIED_KEY) ?? "null");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const record = parsed as Record<string, unknown>;
    if (typeof record.account !== "string" || typeof record.id !== "string") return undefined;
    return { account: record.account, id: record.id, isMain: record.isMain !== false, isKids: record.isKids === true };
  } catch {
    return undefined;
  }
}

/** False when the browser couldn't keep it (storage full or blocked). */
export function writeApplied(record: AppliedRecord | undefined, kv: KeyValue = browserKeyValue): boolean {
  return kv.write(APPLIED_KEY, record ? JSON.stringify(record) : null);
}
