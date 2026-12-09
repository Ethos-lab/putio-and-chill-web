/** The profile editor's and Settings' words and choices (native `ProfileEditor`, `SettingsView`). */
import { PROFILE_ICONS, type ProfileIconName } from "./iconNames";

const GONE = "Their watch history and lists will be gone from every device.";

/** The editor's delete message (spec strings), Kids additions included. `otherKids`: another Kids profile stays. */
export function deleteMessage(input: { isKids: boolean; otherKids: boolean }): string {
  if (!input.isKids) return GONE;
  return input.otherKids
    ? `${GONE} The PIN is reset: set a new one for the other Kids profiles.`
    : `${GONE} The PIN is reset: the next Kids profile asks for a new one.`;
}

/** "Continue Watching, watched marks and My List from this browser go to this profile instead of <main>." */
export function historyLine(mainName: string): string {
  return `Continue Watching, watched marks and My List from this browser go to this profile instead of ${mainName}.`;
}

/** "1 profile" / "3 profiles". */
export function profilesValue(count: number): string {
  return `${count} profile${count === 1 ? "" : "s"}`;
}

/** A new profile starts on an icon nobody has yet (popcorn when every one is taken). */
export function firstFreeIcon(taken: readonly string[]): ProfileIconName {
  return PROFILE_ICONS.find((icon) => !taken.includes(icon)) ?? "popcorn";
}
