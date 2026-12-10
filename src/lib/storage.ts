/** Small typed wrappers over localStorage. Reads never throw (private windows, full storage). */

/** Set when another tab changed who the browser is (lib/otherTabs.ts): this tab writes nothing more before it loads
 * again, so its stale person in memory never lands over the other tab's. */
let frozen = false;

/** What this tab last wrote under each key (null: removed), for lib/otherTabs.ts to tell its own changes from another
 * tab's. */
const written = new Map<string, string | null>();

/** What this tab last wrote under `key`; undefined: it never has. */
export function lastWritten(key: string): string | null | undefined {
  return written.get(key);
}

/** Starts counting this tab's writes afresh (the values in storage now are the baseline). */
export function forgetWritten(): void {
  written.clear();
}

/** Stops (or with false allows again) every write from this tab. */
export function freezeStorage(on = true): void {
  frozen = on;
}
export function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJSON(key: string, value: unknown): void {
  if (frozen) return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the app still works, it just forgets on reload.
  }
}

export function readString(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** False when the browser refused it (storage full or blocked). */
export function writeString(key: string, value: string | null): boolean {
  if (frozen) return false;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    written.set(key, value);
    return true;
  } catch {
    // The app still works, it just forgets on reload.
    return false;
  }
}

export const keys = {
  /** The IMDb watch history (lib/watchHistory/store.ts): ratings and check-ins matched to TMDB. */
  watchHistory: "pc.watchHistory.v1",
  /** When the IMDb watchlist's artwork was last looked at again (api/lists/artwork.ts). */
  imdbArtworkAt: "pc.lists.imdbArtworkAt.v1",
  /** IMDb ratings by title for the title page (lib/imdbRatings.ts). */
  imdbRatings: "pc.imdbRatings.v1",
  putioToken: "pc.putio.token",
  /** "1" once put.io stopped accepting the sign-in (revoked or expired): the app says so until a sign-in. */
  putioRevoked: "pc.putio.revoked",
  /** Left by older versions (a second account's token); removed at launch. */
  oldChillToken: "pc.chill.token",
  library: "pc.library.v1",
  matches: "pc.matches.v1",
  /** Fix Match choices (matchOverrides.ts). */
  matchOverrides: "pc.matchOverrides.v1",
  chapters: "pc.chapters.v1",
  /** Per show, how long before the end the credits started (lib/player/creditsMemory.ts). */
  creditsSamples: "pc.creditsSamples.v1",
  /** TheIntroDB answers per episode (lib/player/introCache.ts). */
  introTimes: "pc.introTimes.v1",
  durations: "pc.durations.v1",
  positions: "pc.positions.v1",
  /** When each file was watched (lib/watched.ts). */
  watched: "pc.watched.v1",
  settings: "pc.settings.v1",
  /** My List before profiles (a plain list): read once into `myListLog`, then removed (lib/myList.ts). */
  myList: "pc.mylist.v1",
  /** My List as dated changes, newest first (lib/myList.ts). */
  myListLog: "pc.mylist.log.v1",
  recentSearches: "pc.search.recent.v1",
  /** The last good search-sources.json read from put.io (lib/sourcesFile.ts). */
  sourcesFile: "pc.sourcesFile.v1",
  /** The person's seen marks per title (lib/profiles/titleMarks.ts). */
  titleMarks: "pc.titleMarks.v1",
  /** The person's ratings: key → { value: 1–10 or null, at } (lib/ratings.ts). */
  ratings: "pc.ratings.v1",
  /** Titles already asked "How was it?" about, per profile id, newest last (lib/ratings.ts). */
  ratingAsks: "pc.ratingAsks.v1",
  /** The person's plays on every device, newest first (lib/profiles/logs.ts). */
  watchLog: "pc.watchLog.v1",
  /** put.io files known to be gone: `{ missingSince: {id: ms}, gone: [id] }` (lib/library.ts). */
  goneFiles: "pc.goneFiles.v1",
  /** Continue Watching cards the person removed: file id → what the card showed. */
  hiddenCards: "pc.hiddenCards.v1",
  /** "false" while the person isn't the main profile: put.io's positions are neither read nor sent. */
  followsShared: "pc.library.followsShared.v1",
  /** When this browser last changed the person's settings, searches and IMDb link (lib/personChanges.ts). */
  personChangedAt: "pc.person.changedAt.v1",
  /** Wrong PIN tries on this device (lib/kids/kidsPin.ts). */
  kidsPinAttempts: "pc.kids.pinAttempts.v1",
  /** web id → native digits of media-server entries; never cleared: hashes only (lib/mediaServers/sourceKeys.ts). */
  sourceKeys: "pc.sourceKeys.v1",
  /** The media servers added in this browser, without their secrets (lib/mediaServers/store.ts). Kept across a put.io sign-out. */
  mediaServers: "pc.mediaServers.v1",
  /** Their tokens and passwords under native's keychain names; never in a profile file. */
  mediaServerSecrets: "pc.mediaServerSecrets.v1",
  /** One id per browser, sent to media servers as the device id. */
  deviceID: "pc.deviceID.v1",
  /** "1" once the welcome flow ended, or an existing user was found at start-up (lib/onboarding.ts). */
  onboarded: "pc.onboarded.v1",
} as const;
