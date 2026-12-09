/** The profile editor's and Settings' words and choices (native `ProfileEditor`, `SettingsView`). */
import { birthYears } from "../kids/kidsFilter";
import { PROFILE_ICONS, type ProfileIconName } from "./iconNames";
import type { KidsInfo, Profile } from "./profileFile";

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

type KidsOf = Pick<Profile, "isMain" | "kids" | "unreadKids">;
export interface KidsFields { isKids: boolean; month: number; year: number }

/** The birth month and year the pickers start on: the profile's, else this month eight years ago (within the years
 * offered). */
export function startBirth(profile: KidsOf | undefined, now: number): { month: number; year: number } {
  const kids = profile?.kids;
  if (kids && birthYears(now).includes(kids.birthYear)) return { month: kids.birthMonth, year: kids.birthYear };
  const today = new Date(now);
  return { month: today.getMonth() + 1, year: today.getFullYear() - 8 };
}

/** The Kids entry as the editor would save it (undefined: an ordinary profile). The main profile is never a Kids one. */
export function kidsChoice(input: KidsFields & { isMain: boolean }): KidsInfo | undefined {
  return input.isKids && !input.isMain ? { birthYear: input.year, birthMonth: input.month } : undefined;
}

/** Anything in the Kids section differs from the profile's (one whose Kids entry can't be read is kept as it is
 * unless something here is changed). */
export function kidsChanged(profile: KidsOf | undefined, fields: KidsFields, now: number): boolean {
  if (!profile) return fields.isKids;
  // As `isKidsProfile`: an unreadable entry counts.
  const wasKids = !profile.isMain && (profile.kids !== undefined || profile.unreadKids !== undefined);
  if (fields.isKids !== wasKids) return true;
  const start = startBirth(profile, now);
  return fields.isKids && (fields.month !== start.month || fields.year !== start.year);
}

/** January … December in the browser's language. */
export function monthNames(locale?: string): string[] {
  const format = new Intl.DateTimeFormat(locale, { month: "long" });
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(2000, i, 1)));
}
