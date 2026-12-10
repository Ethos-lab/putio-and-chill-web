/** Sign-out's forgetting of the person (positions, marks, the watch log, My List, recent searches, subtitle picks,
 * ratings, their settings and IMDb link, change stamps), apart from the profile code so the first page load doesn't carry it (lib/signOut.ts). */
import { allChoices, replaceChoices, type SubtitleChoice } from "../components/player/subtitleChoices";
import { library, type PersonWatch } from "./library";
import { clearMyList } from "./myList";
import { resetChanges } from "./personChanges";
import { clearRatings } from "./ratings";
import { replaceRecentSearches } from "./recentSearches";
import { loadSettings, replaceSettings, withoutPerson } from "./settings";

/** What of the media servers' watch state (their files' positions, marks, removed cards, log plays, subtitle picks)
 * the one person left after put.io goes has, as native's `resetToMainOrDefaults(withoutPutio:)`:
 * - "current": the main profile was in use: its own stays;
 * - "none": the defaults (another account's profile at launch): none;
 * - main's copy (another profile was in use): main's, never the leaving profile's.
 * The servers' entries and reads always stay: they are this browser's. */
export type SourceWatchKept = "current" | "none" | { watch: PersonWatch; subtitleChoices: Record<string, SubtitleChoice> };

const ofSources = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => Number(id) < 0));

export function clearPerson(keep: SourceWatchKept = "current"): void {
  const choices = keep === "current" ? ofSources(allChoices()) : keep === "none" ? {} : ofSources(keep.subtitleChoices);
  library.clear({ keepSources: true, keepSourceWatch: keep === "current" });
  if (typeof keep === "object") {
    const w = keep.watch;
    library.adoptWatchState({ positions: ofSources(w.positions), hiddenCards: ofSources(w.hiddenCards), log: w.log.filter((e) => e.fileID < 0), seen: {} }, true);
  }
  clearMyList();
  replaceRecentSearches([]);
  replaceChoices(choices);
  clearRatings();
  replaceSettings(withoutPerson(loadSettings()));
  resetChanges();
}
