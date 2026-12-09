/** The profile icons' stored names (native `ProfileIcon`), apart from the file code so the avatar in the top bar
 * doesn't bring it into the first page load. */
export const PROFILE_ICONS = ["popcorn", "film", "clapper", "masks", "tv", "game", "crown", "star", "flame", "moon", "paw", "headphones"] as const;
export type ProfileIconName = (typeof PROFILE_ICONS)[number];
/** Unknown names (a newer build's icon) are popcorn. */
export function iconNamed(name: string): ProfileIconName {
  return (PROFILE_ICONS as readonly string[]).includes(name) ? (name as ProfileIconName) : "popcorn";
}
