/** Sign-out's forgetting of the person (positions, marks, the watch log, My List, recent searches, subtitle picks,
 * change stamps), apart from the profile code so the first page load doesn't carry it (lib/signOut.ts). */
import { replaceChoices } from "../components/player/subtitleChoices";
import { library } from "./library";
import { clearMyList } from "./myList";
import { resetChanges } from "./personChanges";
import { replaceRecentSearches } from "./recentSearches";

export function clearPerson(): void {
  library.clear();
  clearMyList();
  replaceRecentSearches([]);
  replaceChoices({});
  resetChanges();
}
