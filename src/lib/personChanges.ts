/** When this browser last changed a part of the person's state that has no dates of its own (ms): their personal
 * settings, recent searches and IMDb link (and, as a "changed here" hint only, their ratings, which carry dates of their
 * own and merge by them: no capture reads that stamp). A capture puts a part into the profile only when it changed here after the
 * profile's copy did (lib/profiles/personState.ts). Applying a profile starts them over. */
import { keys, readJSON, writeJSON, writeString } from "./storage";

export type PersonPart = "settings" | "searches" | "imdb" | "ratings";
const PARTS: readonly PersonPart[] = ["settings", "searches", "imdb", "ratings"];

export function changedAt(): Partial<Record<PersonPart, number>> {
  const saved = readJSON<Record<string, unknown>>(keys.personChangedAt, {});
  const out: Partial<Record<PersonPart, number>> = {};
  if (typeof saved !== "object" || saved === null) return out;
  for (const part of PARTS) {
    const at = saved[part];
    if (typeof at === "number" && Number.isFinite(at)) out[part] = at;
  }
  return out;
}

export function stampChange(part: PersonPart, at: number = Date.now()): void {
  writeJSON(keys.personChangedAt, { ...changedAt(), [part]: at });
}

export function resetChanges(): void {
  writeString(keys.personChangedAt, null);
}
