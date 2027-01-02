/** What this browser holds of one person (positions, marks, the watch log, My List, recent searches, subtitle picks,
 * personal settings, the IMDb link), captured into their profile and applied from one. Ports of native
 * `AppModel.captured(_:into:baseline:now:)`, `applyNow`/`watchState(for:)` and `AppSettings.personal`. Native tells
 * this device's changes from another's with a baseline; the web stamps its changes instead (lib/personChanges.ts). */
import { allChoices, replaceChoices, type SubtitleChoice } from "../../components/player/subtitleChoices";
import { library, type PersonWatch } from "../library";
import { clearPerson } from "../personClear";
import { myListChanges, replaceMyList } from "../myList";
import { changedAt, resetChanges, type PersonPart } from "../personChanges";
import { allRatings, replaceRatings } from "../ratings";
import { recentSearches, replaceRecentSearches } from "../recentSearches";
import { loadSettings, replaceSettings, type AppSettings } from "../settings";
import { mergeChanges, mergeRatings, mergeWatchLog, savedTitles, setOwn } from "./logs";
import {
  asSaved, isKidsProfile, mergeProfiles, sameContent, type MyListChange, type PersonalSettings, type Profile, type SubtitleChoiceRecord,
  type TitleRating, type WatchProgressRecord,
} from "./profileFile";
import { mergeMarks } from "./titleMarks";

export interface PersonState {
  watch: PersonWatch;
  settings: AppSettings;
  changedAt: Partial<Record<PersonPart, number>>;
  myList: MyListChange[];
  recentSearches: string[];
  subtitleChoices: Record<string, SubtitleChoiceRecord>;
  ratings: Record<string, TitleRating>;
  /** Files gone from the library long enough (`LibraryIndex.longGone`): they leave the profile. */
  longGone: ReadonlySet<number>;
  /** Files whose watched mark has no position (`LibraryIndex.marksWithoutPosition`): exported as this browser's, but
   * kept from before positions carried marks, so maybe put.io's. Not this browser's own history. */
  marksOnly?: ReadonlySet<number>;
}

export interface Applied {
  watch: PersonWatch;
  settings: AppSettings;
  myList: MyListChange[];
  recentSearches: string[];
  subtitleChoices: Record<string, SubtitleChoiceRecord>;
  ratings: Record<string, TitleRating>;
  /** The main profile: put.io's positions are read and sent. */
  followsShared: boolean;
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

// MARK: Settings

/** The profile's settings with this browser's personal values on top (unknown and unused ones kept). */
export function personalFrom(settings: AppSettings, base: PersonalSettings): PersonalSettings {
  const out: PersonalSettings = structuredClone(base);
  if (settings.audioLanguage === null) delete out.audioLanguage;
  else out.audioLanguage = settings.audioLanguage;
  out.subtitleLanguages = [...settings.subtitleLanguages];
  out.subtitleStyle = { ...settings.subtitleStyle };
  out.autoPlayNextEpisode = settings.autoPlayNextEpisode;
  out.autoPlayCountdown = settings.autoPlayCountdown;
  if (settings.defaultResolution === null) delete out.defaultResolution;
  else out.defaultResolution = settings.defaultResolution;
  out.oneTapGet = settings.oneTapGet;
  out.skipIntros = settings.skipIntros;
  out.askForRating = settings.askForRating;
  out.smartGet = {};
  if (settings.smartGet.resolution !== null) out.smartGet.resolution = settings.smartGet.resolution;
  if (settings.smartGet.maxSizeGB !== null) out.smartGet.maxSizeGB = settings.smartGet.maxSizeGB;
  return out;
}

/** The browser's settings with the profile's personal values (shared ones untouched). */
export function withPersonal(settings: AppSettings, personal: PersonalSettings, imdbLink: string | null): AppSettings {
  return {
    ...settings,
    audioLanguage: personal.audioLanguage ?? null,
    subtitleLanguages: [...personal.subtitleLanguages],
    subtitleLanguage: personal.subtitleLanguages[0] ?? null,
    subtitleStyle: { ...personal.subtitleStyle },
    autoPlayNextEpisode: personal.autoPlayNextEpisode,
    autoPlayCountdown: personal.autoPlayCountdown,
    defaultResolution: personal.defaultResolution ?? null,
    oneTapGet: personal.oneTapGet,
    skipIntros: personal.skipIntros,
    askForRating: personal.askForRating,
    smartGet: { resolution: personal.smartGet.resolution ?? null, maxSizeGB: personal.smartGet.maxSizeGB ?? null },
    imdbWatchlist: imdbLink,
  };
}

/** The values the web sets are the same (the rest come from the profile's anyway). */
function samePersonal(a: PersonalSettings, b: PersonalSettings): boolean {
  const s = (p: PersonalSettings) => [
    p.audioLanguage, p.subtitleLanguages, p.subtitleStyle.size, p.subtitleStyle.background, p.subtitleStyle.color, p.subtitleStyle.typeface,
    p.autoPlayNextEpisode, p.autoPlayCountdown, p.defaultResolution, p.oneTapGet, p.skipIntros, p.askForRating, p.smartGet.resolution, p.smartGet.maxSizeGB,
  ];
  return JSON.stringify(s(a)) === JSON.stringify(s(b));
}

export { pickSubtitleLanguage } from "../settings";

// MARK: Subtitle picks

export function toChoiceRecord(choice: SubtitleChoice): SubtitleChoiceRecord {
  switch (choice.source) {
    case "off":
      return { subtitleFileID: 0, language: "", release: "", offset: 0, isOff: true };
    case "putio":
      return { subtitleFileID: 0, putioKey: choice.key, language: choice.language, release: choice.label, offset: choice.offset, isOff: false };
    case "opensubtitles":
      return { subtitleFileID: choice.fileID, language: choice.language, release: choice.label, offset: choice.offset, isOff: false };
  }
}

/** undefined: a pick of neither put.io's track nor an OpenSubtitles file (nothing the web can show). */
export function fromChoiceRecord(record: SubtitleChoiceRecord): SubtitleChoice | undefined {
  if (record.isOff) return { source: "off" };
  if (record.putioKey) return { source: "putio", key: record.putioKey, label: record.release, language: record.language, offset: record.offset };
  if (record.subtitleFileID !== 0) return { source: "opensubtitles", fileID: record.subtitleFileID, label: record.release, language: record.language, offset: record.offset };
  return undefined;
}

// MARK: Capture

const sameProgress = (a: WatchProgressRecord, b: WatchProgressRecord) =>
  a.seconds === b.seconds && a.watchedAt === b.watchedAt && a.finishedAt === b.finishedAt;

/** The person's state merged into `into` (as put.io will have it), updatedAt = now when anything changed. */
export function capture(state: PersonState, into: Profile, now: number): Profile {
  const mine = structuredClone(into);
  const positions: Record<string, WatchProgressRecord> = {};
  for (const [id, here] of Object.entries(state.watch.positions)) {
    // put.io is the main profile's own record of its positions: the ones read from it stay out of main's file.
    if (into.isMain && here.source === "putio") continue;
    // Only what a position says counts; a newer date for the same thing changes nothing.
    const known = has(into.watch.positions, id) ? into.watch.positions[id] : undefined;
    setOwn(positions, id, known && sameProgress(known, here) ? { ...known } : { ...here });
  }
  mine.watch = { positions, hiddenCards: { ...state.watch.hiddenCards }, log: mergeWatchLog(into.watch.log, state.watch.log) };
  mine.seen = mergeMarks(into.seen, state.watch.seen, now);
  mine.ratings = mergeRatings(into.ratings, state.ratings);

  const settingsAt = state.changedAt.settings;
  if (settingsAt !== undefined && settingsAt > into.settingsAt) {
    const personal = personalFrom(state.settings, into.settings);
    if (!samePersonal(personal, into.settings)) {
      mine.settings = personal;
      mine.settingsAt = settingsAt;
    }
  }
  const imdbAt = state.changedAt.imdb;
  if (imdbAt !== undefined && imdbAt > into.imdbLinkAt) {
    const link = state.settings.imdbWatchlist ?? undefined;
    if (link === undefined) delete mine.imdbLink;
    else mine.imdbLink = link;
    mine.imdbLinkAt = imdbAt;
  }
  mine.myList = mergeChanges(into.myList, state.myList, now);
  const searchedAt = state.changedAt.searches;
  mine.recentSearches = searchedAt !== undefined && searchedAt > into.updatedAt ? [...state.recentSearches] : [...into.recentSearches];
  // Per file this browser's pick wins.
  const choices: Record<string, SubtitleChoiceRecord> = {};
  for (const source of [into.subtitleChoices, state.subtitleChoices]) for (const [k, v] of Object.entries(source)) setOwn(choices, k, { ...v });
  mine.subtitleChoices = choices;
  mine.updatedAt = into.updatedAt;

  const result = mergeProfiles(into, mine, now);
  // `mergeProfiles` takes these from the newer copy; here this browser's are the newer ones.
  result.recentSearches = mine.recentSearches;
  result.subtitleChoices = mine.subtitleChoices;
  // Files gone from here long ago: the profile stops carrying them (whichever copy still had them).
  if (state.longGone.size) {
    const kept = (id: string) => !state.longGone.has(Number(id));
    for (const id of Object.keys(result.watch.positions)) {
      const here = has(state.watch.positions, id) ? state.watch.positions[id] : undefined;
      if (!kept(id) && !here?.pending) delete result.watch.positions[id];
    }
    for (const id of Object.keys(result.watch.hiddenCards)) if (!kept(id)) delete result.watch.hiddenCards[id];
  }
  const saved = asSaved(result);
  if (!sameContent(saved, into)) saved.updatedAt = Math.max(now, into.updatedAt);
  return saved;
}

// MARK: Apply

/** What applying `profile` writes. Kids profiles have no IMDb link. */
export function applied(profile: Profile, current: AppSettings): Applied {
  const p = structuredClone(profile);
  return {
    watch: { positions: p.watch.positions, hiddenCards: p.watch.hiddenCards, log: p.watch.log, seen: p.seen },
    settings: withPersonal(current, p.settings, isKidsProfile(p) ? null : p.imdbLink ?? null),
    myList: p.myList,
    recentSearches: p.recentSearches,
    subtitleChoices: p.subtitleChoices,
    ratings: p.ratings,
    followsShared: p.isMain,
  };
}

/** This browser's own history, worth giving to a profile (native `deviceHasHistory`): positions played here or on
 * the person's other devices (put.io's alone are the main profile's anyway, and so are the marks made from them),
 * recent plays, My List saves. (Followed shows aren't on the web.) */
export function hasOwnHistory(state: PersonState): boolean {
  const marksOnly = state.marksOnly ?? new Set<number>();
  return Object.entries(state.watch.positions).some(([id, p]) => p.source !== "putio" && !marksOnly.has(Number(id))) || state.watch.log.length > 0
    || savedTitles(state.myList).length > 0;
}

// MARK: The browser

export interface PersonIO {
  read(): PersonState;
  write(a: Applied, profile: Profile): void;
  /** Clears what `profile`'s other devices marked unwatched since it was watched here. */
  followUnwatched(profile: Profile): void;
  /** Empties the person. What stays of the media servers' watch state (lib/personClear.ts): "current" (default: the
   * main profile was in use), "none" (the defaults), or main's copy (`Profile`) when another profile was in use. */
  clear(keep?: "current" | "none" | Profile): void;
  /** A joining browser's history waits for its first pick: out of put.io meanwhile (`LibraryIndex.holdSharedWatchState`). */
  holdShared(held: boolean): void;
}

/** Over library, settings, myList, recentSearches, subtitle choices, ratings and personChanges. `write` resets the change
 * stamps; `clear` empties the person (sign-out). */
export const browserPerson: PersonIO = {
  read() {
    const choices: Record<string, SubtitleChoiceRecord> = {};
    for (const [id, choice] of Object.entries(allChoices())) setOwn(choices, id, toChoiceRecord(choice));
    return {
      watch: library.exportWatchState(), settings: loadSettings(), changedAt: changedAt(), myList: myListChanges(),
      recentSearches: recentSearches(), subtitleChoices: choices, ratings: allRatings(), longGone: library.longGone(),
      marksOnly: library.marksWithoutPosition(),
    };
  },
  write(a, profile) {
    library.adoptWatchState(a.watch, a.followsShared);
    // The profile's plays on other devices: newer positions win, watched plays mark titles (native `applyNow`).
    library.noteOtherDevices(profile.watch.log);
    replaceSettings(a.settings);
    replaceMyList(a.myList);
    replaceRecentSearches(a.recentSearches);
    const choices: Record<string, SubtitleChoice> = {};
    for (const [id, record] of Object.entries(a.subtitleChoices)) {
      const choice = fromChoiceRecord(record);
      if (choice) setOwn(choices, id, choice);
    }
    replaceChoices(choices);
    replaceRatings(a.ratings);
    resetChanges();
  },
  followUnwatched(profile) {
    library.noteOtherDevices(profile.watch.log.filter((entry) => entry.unwatched));
    library.noteUnwatchedCopies(profile.watch.positions, profile.seen);
  },
  holdShared(held) {
    library.holdSharedWatchState(held);
  },
  clear(keep) {
    if (keep === undefined || typeof keep === "string") return clearPerson(keep);
    const choices: Record<string, SubtitleChoice> = {};
    for (const [id, record] of Object.entries(keep.subtitleChoices)) {
      const choice = fromChoiceRecord(record);
      if (choice) setOwn(choices, id, choice);
    }
    clearPerson({ watch: { ...structuredClone(keep.watch), seen: {} }, subtitleChoices: choices });
  },
};
