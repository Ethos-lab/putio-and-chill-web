/** Sign-out's forgetting of the person (positions, marks, the watch log, My List, recent searches, subtitle picks,
 * ratings, their settings and IMDb link, change stamps), apart from the profile code so the first page load doesn't carry it (lib/signOut.ts). */
import { replaceChoices } from "../components/player/subtitleChoices";
import { library } from "./library";
import { clearMyList } from "./myList";
import { resetChanges } from "./personChanges";
import { clearRatings } from "./ratings";
import { replaceRecentSearches } from "./recentSearches";
import { loadSettings, replaceSettings, withoutPerson } from "./settings";

export function clearPerson(): void {
  // The media servers' entries and their files' watch state stay: they are this browser's (lib/library.ts `clear`).
  library.clear({ keepSources: true });
  clearMyList();
  replaceRecentSearches([]);
  replaceChoices({});
  clearRatings();
  replaceSettings(withoutPerson(loadSettings()));
  resetChanges();
}
