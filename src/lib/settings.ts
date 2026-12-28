/** The app's settings (the iPhone app's AppSettings, minus what only a device can do), saved in this browser.
 * Read them with useSettings(); outside React, loadSettings(). */
import { useSyncExternalStore, type CSSProperties } from "react";
import { isOldFolder } from "./folders";
import { stampChange } from "./personChanges";
import { keys, readJSON, writeJSON } from "./storage";

/** A source turned on or off by its id (the recipe's id in search-sources.json). One with no entry is on. */
export interface SourceConfig {
  id: string;
  enabled: boolean;
}

export interface SmartGetRule {
  /** 4320, 2160, 1080, 720, 480; null = the best there is. */
  resolution: number | null;
  /** Largest release Get & Watch picks, in GB; null = no limit. */
  maxSizeGB: number | null;
}

/** What happens when a download doesn't fit in put.io: show what would be deleted and ask, once; delete it without
 * asking, then say what went; or only say there isn't enough space. */
export type MakeRoomMode = "ask" | "automatic" | "off";

export interface SubtitleStyle {
  size: "small" | "medium" | "large" | "extraLarge";
  background: "none" | "translucent" | "solid";
  color: "white" | "yellow" | "cyan" | "green";
  typeface: "standard" | "rounded" | "serif" | "monospaced";
}

export interface PutioFolderRef {
  id: number;
  path: string;
}

export interface AppSettings {
  sources: SourceConfig[];
  /** The lowest resolution Versions lists when it opens (that and higher); null = all. */
  defaultResolution: number | null;
  /** "Get & Watch" sends the best release straight away instead of opening Versions. */
  oneTapGet: boolean;
  smartGet: SmartGetRule;
  /** Next episode plays by itself at the end. */
  autoPlayNextEpisode: boolean;
  /** A Get & Watch that finishes while its title is open counts down and plays. */
  autoPlayCountdown: boolean;
  /** TV episodes skip their intro by themselves when its times are known (per profile). */
  skipIntros: boolean;
  /** Ask "How was it?" after a movie or episode is watched (per profile). */
  askForRating: boolean;
  /** Preferred subtitle languages in order (ISO 639-1); empty = off. Set this list: `subtitleLanguage` follows it. */
  subtitleLanguages: string[];
  /** The list's first entry, null = off (what older builds read). */
  subtitleLanguage: string | null;
  /** ISO 639-1; null = the original track. */
  audioLanguage: string | null;
  subtitleStyle: SubtitleStyle;
  /** For OpenSubtitles results in the player (opensubtitles.com → API consumers). */
  openSubtitlesKey: string | null;
  /** The person's MDBList API key (shared by the profiles here, as native's keychain item). */
  mdblistKey: string | null;
  libraryAutoUpdate: boolean;
  libraryUpdateMinutes: number;
  /** Where Get & Watch saves in put.io; null = Movies and TV Series at the top of put.io. */
  moviesFolder: PutioFolderRef | null;
  tvFolder: PutioFolderRef | null;
  /** Episodes go into "Season N" folders inside the show's folder. */
  seasonFolders: boolean;
  /** Delete movies finished this many days ago; null = off. */
  autoCleanDays: number | null;
  /** IMDb watchlist link, shown on Home. */
  imdbWatchlist: string | null;
  /** A download that doesn't fit in put.io makes room by deleting whole downloads in Movies and TV Series, the ones
   * unseen longest first. Off: just says there isn't enough space. Read both through `makeRoomMode`. */
  makeRoom: boolean;
  /** Makes that room without asking first (only while `makeRoom` is on). */
  makeRoomWithoutAsking: boolean;
  /** A new download replaces an older version of the same title (the old one goes to put.io's Trash). */
  keepOneVersion: boolean;
}

export const defaultSettings: AppSettings = {
  sources: [],
  defaultResolution: null,
  oneTapGet: true,
  smartGet: { resolution: 1080, maxSizeGB: 10 },
  autoPlayNextEpisode: true,
  autoPlayCountdown: true,
  skipIntros: false,
  askForRating: true,
  subtitleLanguages: [],
  subtitleLanguage: null,
  audioLanguage: null,
  subtitleStyle: { size: "medium", background: "translucent", color: "white", typeface: "standard" },
  openSubtitlesKey: null,
  mdblistKey: null,
  libraryAutoUpdate: true,
  libraryUpdateMinutes: 60,
  moviesFolder: null,
  tvFolder: null,
  seasonFolders: true,
  autoCleanDays: null,
  imdbWatchlist: null,
  makeRoom: true,
  makeRoomWithoutAsking: false,
  keepOneVersion: true,
};

/** The settings that belong to a person (their profile's `settings`); the rest are the house's or this browser's.
 * The IMDb link is the person's too, kept in the profile beside them (`imdbWatchlist`). */
export const PERSONAL_KEYS: readonly (keyof AppSettings)[] = [
  "audioLanguage", "subtitleLanguage", "subtitleLanguages", "subtitleStyle", "autoPlayNextEpisode", "autoPlayCountdown",
  "defaultResolution", "oneTapGet", "smartGet", "skipIntros", "askForRating",
];

/** The same settings with the person's (their settings and IMDb link) back to the defaults; the house's and this
 * browser's are kept. Sign-out forgets the person with this (lib/personClear.ts). */
export function withoutPerson(settings: AppSettings): AppSettings {
  const personal = Object.fromEntries(PERSONAL_KEYS.map((k) => [k, structuredClone(defaultSettings[k])]));
  return { ...settings, ...personal, imdbWatchlist: null };
}

/** Picking `code` moves it to the front (others kept); null empties the list. */
export function pickSubtitleLanguage(list: readonly string[], code: string | null): string[] {
  return code === null ? [] : [code, ...list.filter((l) => l !== code)];
}

/** Trimmed, no empties, each once. */
export function cleanLanguages(list: readonly string[]): string[] {
  const seen = new Set<string>();
  return list.map((l) => l.trim()).filter((l) => l !== "" && !seen.has(l) && (seen.add(l), true));
}

/** `list` with the entry at `index` moved by `offset`; unchanged past either end. */
export function moveLanguage(list: readonly string[], index: number, offset: number): string[] {
  const target = index + offset;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const out = [...list];
  [out[index], out[target]] = [out[target], out[index]];
  return out;
}

/** `subtitleLanguage` as the list's first entry. */
const withFirstLanguage = (s: AppSettings): AppSettings => ({ ...s, subtitleLanguage: s.subtitleLanguages[0] ?? null });

/** Saved settings with defaults for anything newer. */
function load(): AppSettings {
  const saved = readJSON<Partial<AppSettings> & { resolution?: number }>(keys.settings, {});
  const merged: AppSettings = { ...defaultSettings, ...saved, subtitleStyle: { ...defaultSettings.subtitleStyle, ...saved.subtitleStyle } };
  // Before profiles there was one language.
  merged.subtitleLanguages = Array.isArray(saved.subtitleLanguages)
    ? saved.subtitleLanguages.filter((l): l is string => typeof l === "string")
    : typeof saved.subtitleLanguage === "string" ? [saved.subtitleLanguage] : [];
  // The first web build kept only { resolution }.
  if (saved.resolution && !saved.smartGet) merged.smartGet = { ...defaultSettings.smartGet, resolution: saved.resolution };
  merged.sources = (Array.isArray(saved.sources) ? saved.sources : [])
    .filter((s): s is SourceConfig => typeof s?.id === "string" && typeof s.enabled === "boolean" && s.id !== "chill")
    .map((s) => ({ id: s.id, enabled: s.enabled }));
  // As in the iPhone app: never more often than every 5 minutes.
  merged.libraryUpdateMinutes = Math.max(5, Number(merged.libraryUpdateMinutes) || defaultSettings.libraryUpdateMinutes);
  const cleaned = withoutOldFolderPicks(withFirstLanguage(merged));
  if (cleaned.moviesFolder !== merged.moviesFolder || cleaned.tvFolder !== merged.tvFolder) writeJSON(keys.settings, cleaned);
  return cleaned;
}

/** The same settings with a folder pick that is the old AMDB/Movies or AMDB/TV set back to the default (those are
 * merged into Movies and TV Series, then removed). Returns `settings` itself when nothing changes. */
export function withoutOldFolderPicks(settings: AppSettings, oldIDs: ReadonlySet<number> = new Set()): AppSettings {
  const movies = settings.moviesFolder && isOldFolder(settings.moviesFolder, oldIDs);
  const tv = settings.tvFolder && isOldFolder(settings.tvFolder, oldIDs);
  if (!movies && !tv) return settings;
  return { ...settings, moviesFolder: movies ? null : settings.moviesFolder, tvFolder: tv ? null : settings.tvFolder };
}

let current = load();
const listeners = new Set<() => void>();

export const loadSettings = (): AppSettings => current;

/** A change made here: a personal one is stamped (lib/personChanges.ts) so it goes into the person's profile. */
export function updateSettings(change: Partial<AppSettings> | ((s: AppSettings) => AppSettings)) {
  const before = current;
  const next = withFirstLanguage(typeof change === "function" ? change(current) : { ...current, ...change });
  if (PERSONAL_KEYS.some((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]))) stampChange("settings");
  if (before.imdbWatchlist !== next.imdbWatchlist) stampChange("imdb");
  set(next);
}

/** Settings put in place from a profile: not a change made here, so nothing is stamped. */
export function replaceSettings(next: AppSettings): void {
  set(withFirstLanguage(next));
}

function set(next: AppSettings) {
  current = next;
  writeJSON(keys.settings, current);
  listeners.forEach((l) => l());
}

export function useSettings(): AppSettings {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current);
}

/** Settings → "When put.io is full": the two saved switches as one choice. */
export const makeRoomMode = (s: Pick<AppSettings, "makeRoom" | "makeRoomWithoutAsking">): MakeRoomMode =>
  (!s.makeRoom ? "off" : s.makeRoomWithoutAsking ? "automatic" : "ask");
export const makeRoomSettings = (mode: MakeRoomMode): Pick<AppSettings, "makeRoom" | "makeRoomWithoutAsking"> =>
  ({ makeRoom: mode !== "off", makeRoomWithoutAsking: mode === "automatic" });

export const isSourceOn = (s: Pick<AppSettings, "sources">, id: string) => s.sources.find((x) => x.id === id)?.enabled ?? true;

export function setSourceOn(id: string, on: boolean) {
  updateSettings((s) => ({ ...s, sources: [...s.sources.filter((x) => x.id !== id), { id, enabled: on }] }));
}

/** The languages offered for audio and subtitles (the iPhone app's list). */
export const languages: { code: string; name: string }[] = [
  { code: "en", name: "English" }, { code: "fa", name: "Persian (فارسی)" }, { code: "es", name: "Spanish" },
  { code: "fr", name: "French" }, { code: "de", name: "German" }, { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" }, { code: "ru", name: "Russian" }, { code: "ar", name: "Arabic" },
  { code: "tr", name: "Turkish" }, { code: "ja", name: "Japanese" }, { code: "ko", name: "Korean" },
  { code: "zh", name: "Chinese" }, { code: "hi", name: "Hindi" },
];

export const languageName = (code: string | null) => (code ? languages.find((l) => l.code === code)?.name.split(" (")[0] ?? code : null);

/** "8K", "4K", "1080p"; "Best" for null. */
export const qualityName = (r: number | null) => (r === null ? "Best" : r === 4320 ? "8K" : r === 2160 ? "4K" : `${r}p`);

/** How subtitles look with this style, for the player's captions and the preview in Settings. Sizes are relative
 * to the player's height where the player sets --subtitle-base (default 22px). */
export function subtitleStyleCSS(style: SubtitleStyle): CSSProperties {
  const size = { small: 0.8, medium: 1, large: 1.3, extraLarge: 1.65 }[style.size];
  const color = { white: "#ffffff", yellow: "#ffe14d", cyan: "#5ee7ff", green: "#5dff8a" }[style.color];
  const fontFamily = {
    standard: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    rounded: "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif",
    serif: "ui-serif, Georgia, 'Times New Roman', serif",
    monospaced: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  }[style.typeface];
  const background = { none: "transparent", translucent: "rgba(0, 0, 0, 0.6)", solid: "#000000" }[style.background];
  return {
    color, fontFamily, backgroundColor: background,
    fontSize: `calc(var(--subtitle-base, 22px) * ${size})`,
    // Without a box, an outline keeps the words readable on bright scenes.
    textShadow: style.background === "none" ? "0 0 3px #000, 0 0 3px #000, 0 1px 2px #000" : undefined,
  };
}
