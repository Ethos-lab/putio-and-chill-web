// A profile's JSON file in put.io, read and written exactly as the native app does (Profile.swift, ProfileFile.swift):
// the same bytes for the same profile, and what this build doesn't know is kept and written back.
//
// Version 1 is out in the world: a later format must stay readable by this build (add fields, never rename, remove or
// change the type of one it reads).
import type { SubtitleStyle } from "../settings";
import { mergeChanges, mergeRatings, mergeWatchLog, setOwn } from "./logs";
import type { ProfileIconName } from "./iconNames";
import { sourceKeys } from "../mediaServers/sourceKeys";
import { BigID, canonicalJSON, fileDate, fromBase64, parseFileDate, parseJSONKeepingIDs, toBase64 } from "./profileJSON";
import { mergeMarks } from "./titleMarks";

export const PROFILE_VERSION = 1;
/** Larger files aren't read (a profile is far smaller; anything bigger isn't one of ours). */
export const PROFILE_MAX_BYTES = 5_000_000;
export { iconNamed, PROFILE_ICONS, type ProfileIconName } from "./iconNames";

/** `icon` is kept as a string so a newer build's icon survives a save here; `photoAt` is when the photo was set. */
export interface ProfilePicture { icon: string; photoAt?: number }
export interface PersonalSettings {
  audioLanguage?: string; subtitleLanguages: string[]; subtitleStyle: SubtitleStyle;
  autoPlayNextEpisode: boolean; autoPlayCountdown: boolean; defaultResolution?: number; oneTapGet: boolean;
  smartGet: { resolution?: number; maxSizeGB?: number }; episodeAlerts: boolean; episodeAlertHour: number;
  askForRating: boolean; skipIntros: boolean;
  /** Settings this build doesn't know, written back unchanged. */
  extra?: Record<string, unknown>;
}
export const defaultPersonalSettings: PersonalSettings = {
  subtitleLanguages: [],
  subtitleStyle: { size: "medium", background: "translucent", color: "white", typeface: "standard" },
  autoPlayNextEpisode: true, autoPlayCountdown: true, oneTapGet: true,
  smartGet: { resolution: 1080, maxSizeGB: 10 },
  episodeAlerts: true, episodeAlertHour: 9, askForRating: true, skipIntros: false,
};
export interface WatchProgressRecord { seconds: number; at: number; source: "device" | "putio" | "otherDevice"; watchedAt?: number; pending: boolean; finishedAt?: number }
export interface WatchLogEntry { fileID: number; name?: string; tmdbID?: number; kind?: "movie" | "tv" | "person"; season?: number; episode?: number; title?: string; posterPath?: string; seconds: number; duration?: number; at: number; device?: string; watched?: boolean;
  /** "Mark as Unwatched" by hand at `at`, not a play: every device clears its copies of the title watched or started before then. */
  unwatched?: boolean }
export interface TitleMark { watched: boolean; at: number }
export interface TitleRating { value: number | null; at: number }
export interface SavedTitle { tmdbID: number; kind: "movie" | "tv" | "person"; title: string; posterPath?: string; backdropPath?: string; year?: number }
export interface MyListChange { title: SavedTitle; at: number; removed: boolean }
export interface SubtitleChoiceRecord { subtitleFileID: number; putioKey?: string; language: string; release: string; offset: number; isOff: boolean }
export interface KidsInfo { birthYear: number; birthMonth: number }
/** salt and hash as the file has them (base64). */
export interface KidsPinRecord { salt: string; hash: string; at: number }
/** Maps keyed by file id in decimal: put.io's as in the file, media-server entries by their web id (the file has
 * native's digits; lib/mediaServers/sourceKeys.ts). */
export interface ProfileWatchState { positions: Record<string, WatchProgressRecord>; hiddenCards: Record<string, number>; log: WatchLogEntry[] }
export interface Profile {
  version: number; id: string; name: string; picture: ProfilePicture; isMain: boolean;
  createdAt: number; identityAt: number; updatedAt: number;
  settings: PersonalSettings; settingsAt: number;
  watch: ProfileWatchState; seen: Record<string, TitleMark>; ratings: Record<string, TitleRating>;
  kids?: KidsInfo; kidsPin?: KidsPinRecord;
  myList: MyListChange[]; followed: MyListChange[];
  imdbLink?: string; imdbLinkAt: number; recentSearches: string[];
  subtitleChoices: Record<string, SubtitleChoiceRecord>;
  /** Kept as read and written back: unknown top-level fields; seen/ratings entries this build can't read; an
   * unreadable kids (non-main) or kidsPin (main). */
  extra?: Record<string, unknown>; unreadSeen?: Record<string, unknown>; unreadRatings?: Record<string, unknown>;
  unreadKids?: unknown; unreadKidsPin?: unknown;
}

export class ProfileFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileFileError";
  }
}

// MARK: - Reading

type Obj = Record<string, unknown>;

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const fail = (what: string): never => { throw new ProfileFileError(what); };
/** A present value: JSON null reads as absent, as native's decodeIfPresent does. */
const field = (o: Obj, k: string): unknown => (has(o, k) && o[k] !== null ? o[k] : undefined);

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
/** A whole number; a BigID outside an id field reads as the nearest number, as JSON.parse did before. */
const wholeOf = (v: unknown): number | undefined => (isInt(v) ? v : v instanceof BigID ? Number(v.digits) : undefined);

function str(o: Obj, k: string): string { const v = field(o, k); return typeof v === "string" ? v : fail(`${k} isn't text.`); }
function optStr(o: Obj, k: string): string | undefined { const v = field(o, k); return v === undefined ? undefined : typeof v === "string" ? v : fail(`${k} isn't text.`); }
function int(o: Obj, k: string): number { const v = wholeOf(field(o, k)); return v !== undefined ? v : fail(`${k} isn't a whole number.`); }
function optInt(o: Obj, k: string): number | undefined { const raw = field(o, k); if (raw === undefined) return undefined; const v = wholeOf(raw); return v !== undefined ? v : fail(`${k} isn't a whole number.`); }
/** A file id: put.io's as they are, native's media-server ids as the app's web ids. */
function fileID(o: Obj, k: string): number {
  const v = field(o, k);
  // A negative id is native's media-server id even inside the safe range: it reads as `native >> 11` too.
  const id = isInt(v) && Number.isSafeInteger(v) ? (v >= 0 ? v : sourceKeys.idOf(String(v))) : v instanceof BigID ? sourceKeys.idOf(v.digits) : undefined;
  return id !== undefined ? id : fail(`${k} isn't a file id.`);
}
function bool(o: Obj, k: string): boolean { const v = field(o, k); return typeof v === "boolean" ? v : fail(`${k} isn't true or false.`); }
function optBool(o: Obj, k: string): boolean | undefined { const v = field(o, k); return v === undefined ? undefined : typeof v === "boolean" ? v : fail(`${k} isn't true or false.`); }
function readDate(v: unknown, k: string): number {
  const ms = typeof v === "string" ? parseFileDate(v) : undefined;
  return ms === undefined ? fail(`${k} isn't a date.`) : ms;
}
function date(o: Obj, k: string): number { return readDate(field(o, k), k); }
function optDate(o: Obj, k: string): number | undefined { const v = field(o, k); return v === undefined ? undefined : readDate(v, k); }
function obj(v: unknown, what: string): Obj { return isObj(v) ? v : fail(`${what} isn't an object.`); }
function list<T>(o: Obj, k: string, read: (v: unknown) => T): T[] {
  const v = field(o, k);
  if (v === undefined) return [];
  return Array.isArray(v) ? v.map(read) : fail(`${k} isn't a list.`);
}
/** Maps keyed by file id: put.io's, and native's media-server ids (read as web ids). Every value must read; keys that
 * aren't whole numbers in Int64 are skipped. */
function fileIDMap<T>(o: Obj, k: string, read: (v: unknown) => T): Record<string, T> {
  const v = field(o, k);
  const out: Record<string, T> = {};
  if (v === undefined) return out;
  for (const [key, value] of Object.entries(obj(v, k))) {
    const item = read(value);
    const n = sourceKeys.idOf(key);
    if (n === undefined) continue;
    const id = String(n);
    if (!has(out, id)) setOwn(out, id, item);
  }
  return out;
}
const only = <T extends string>(v: unknown, allowed: readonly T[], what: string): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fail(`${what} isn't one of ${allowed.join(", ")}.`);
const KINDS = ["movie", "tv", "person"] as const;
const SOURCES = ["device", "putio", "otherDevice"] as const;

/** Only what is there: no key for an absent value. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o)) if ((o as Obj)[k] === undefined) delete (o as Obj)[k];
  return o;
}

function readPosition(v: unknown): WatchProgressRecord {
  const o = obj(v, "A position");
  return compact({
    seconds: int(o, "seconds"), at: date(o, "at"), source: only(o.source, SOURCES, "source"),
    watchedAt: optDate(o, "watchedAt"), pending: bool(o, "pending"), finishedAt: optDate(o, "finishedAt"),
  });
}

function readLogEntry(v: unknown): WatchLogEntry {
  const o = obj(v, "A play");
  const kind = field(o, "kind");
  return compact({
    fileID: fileID(o, "fileID"), name: optStr(o, "name"), tmdbID: optInt(o, "tmdbID"),
    kind: kind === undefined ? undefined : only(kind, KINDS, "kind"),
    season: optInt(o, "season"), episode: optInt(o, "episode"), title: optStr(o, "title"), posterPath: optStr(o, "posterPath"),
    seconds: int(o, "seconds"), duration: optInt(o, "duration"), at: date(o, "at"), device: optStr(o, "device"),
    watched: optBool(o, "watched"), unwatched: optBool(o, "unwatched"),
  });
}

function readSavedTitle(v: unknown): SavedTitle {
  const o = obj(v, "A title");
  return compact({
    tmdbID: int(o, "tmdbID"), kind: only(o.kind, KINDS, "kind"), title: str(o, "title"),
    posterPath: optStr(o, "posterPath"), backdropPath: optStr(o, "backdropPath"), year: optInt(o, "year"),
  });
}

function readChange(v: unknown): MyListChange {
  const o = obj(v, "A change");
  return { title: readSavedTitle(o.title), at: date(o, "at"), removed: bool(o, "removed") };
}

function readChoice(v: unknown): SubtitleChoiceRecord {
  const o = obj(v, "A subtitle choice");
  const offset = field(o, "offset");
  if (offset !== undefined && typeof offset !== "number") fail("offset isn't a number.");
  return compact({
    subtitleFileID: optInt(o, "subtitleFileID") ?? 0, putioKey: optStr(o, "putioKey"), language: optStr(o, "language") ?? "",
    release: optStr(o, "release") ?? "", offset: (offset as number | undefined) ?? 0, isOff: optBool(o, "isOff") ?? false,
  });
}

/** A mark of `seen`: `{watchedAt}`, or else `{unwatchedAt}`; undefined when this build can't read it. */
function readMark(v: unknown): TitleMark | undefined {
  try {
    const o = obj(v, "A mark");
    const watchedAt = optDate(o, "watchedAt");
    return watchedAt !== undefined ? { watched: true, at: watchedAt } : { watched: false, at: date(o, "unwatchedAt") };
  } catch {
    return undefined;
  }
}

/** A rating: `v` (null, or 1 to 10) and `at` (a date, or milliseconds); undefined when this build can't read it. */
function readRating(v: unknown): TitleRating | undefined {
  if (!isObj(v) || !has(v, "v")) return undefined;
  const value = v.v;
  if (value !== null && !(isInt(value) && value >= 1 && value <= 10)) return undefined;
  const at = typeof v.at === "string" ? parseFileDate(v.at) : typeof v.at === "number" && Number.isFinite(v.at) ? Math.round(v.at) : undefined;
  return at === undefined ? undefined : { value, at };
}

function readKids(v: unknown): KidsInfo | undefined {
  if (!isObj(v) || !isInt(v.birthYear)) return undefined;
  const month = isInt(v.birthMonth) ? v.birthMonth : 1;
  return { birthYear: v.birthYear, birthMonth: Math.min(Math.max(month, 1), 12) };
}

function readPin(v: unknown): KidsPinRecord | undefined {
  if (!isObj(v) || typeof v.salt !== "string" || typeof v.hash !== "string" || typeof v.at !== "string") return undefined;
  const salt = fromBase64(v.salt), hash = fromBase64(v.hash), at = parseFileDate(v.at);
  return salt && hash && at !== undefined ? { salt: toBase64(salt), hash: toBase64(hash), at } : undefined;
}

const SETTINGS_KEYS = ["audioLanguage", "subtitleLanguage", "subtitleLanguages", "subtitleStyle", "autoPlayNextEpisode", "autoPlayCountdown", "defaultResolution", "oneTapGet", "smartGet", "episodeAlerts", "episodeAlertHour", "askForRating", "skipIntros"];
const PROFILE_KEYS = ["version", "id", "name", "picture", "isMain", "createdAt", "identityAt", "updatedAt", "settings", "settingsAt", "watch", "myList", "followed", "imdbLink", "imdbLinkAt", "recentSearches", "subtitleChoices", "seen", "ratings", "kids", "kidsPin"];

/** The list as read. Without a list (an older file): `[first]`. With one whose first entry isn't `first`: an older
 * build changed the one language it knows, so that change wins (moved to the front; none turns subtitles off). */
function readSubtitleLanguages(list: string[] | undefined, first: string | undefined): string[] {
  if (list === undefined) return first === undefined ? [] : [first];
  const seen = new Set<string>();
  const cleaned = list.map((l) => l.trim()).filter((l) => l !== "" && !seen.has(l) && seen.add(l));
  if (cleaned[0] === first) return cleaned;
  return first === undefined ? [] : [first, ...cleaned.filter((l) => l !== first)];
}

/** A value kept as read, with every BigID in it as the nearest number (as JSON.parse read it before): kept values go
 * through structuredClone, which would make a BigID a plain object. */
function keptValue(v: unknown): unknown {
  if (v instanceof BigID) return Number(v.digits);
  if (Array.isArray(v)) return v.map(keptValue);
  if (isObj(v)) {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) setOwn(out, k, keptValue(x));
    return out;
  }
  return v;
}

function unknownFields(o: Obj, known: string[]): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!known.includes(k)) setOwn(out, k, keptValue(v));
  return Object.keys(out).length > 0 ? out : undefined;
}

function readSettings(v: unknown): PersonalSettings {
  const o = obj(v, "settings");
  const d = defaultPersonalSettings;
  const first = optStr(o, "subtitleLanguage");
  const rawList = field(o, "subtitleLanguages");
  const subtitleLanguages = readSubtitleLanguages(
    Array.isArray(rawList) && rawList.every((l) => typeof l === "string") ? (rawList as string[]) : undefined, first);
  const style = field(o, "subtitleStyle");
  const subtitleStyle: SubtitleStyle = { ...d.subtitleStyle };
  if (isObj(style)) {
    const pick = <K extends keyof SubtitleStyle>(k: K, allowed: readonly SubtitleStyle[K][]) => {
      if (allowed.includes(style[k] as SubtitleStyle[K])) subtitleStyle[k] = style[k] as SubtitleStyle[K];
    };
    pick("size", ["small", "medium", "large", "extraLarge"]);
    pick("background", ["none", "translucent", "solid"]);
    pick("color", ["white", "yellow", "cyan", "green"]);
    pick("typeface", ["standard", "rounded", "serif", "monospaced"]);
  }
  let smartGet: PersonalSettings["smartGet"] = { ...d.smartGet };
  const rule = field(o, "smartGet");
  if (isObj(rule)) {
    const resolution = field(rule, "resolution"), maxSizeGB = field(rule, "maxSizeGB");
    if (resolution === undefined || isInt(resolution)) {
      if (maxSizeGB === undefined || (typeof maxSizeGB === "number" && Number.isFinite(maxSizeGB))) smartGet = compact({ resolution, maxSizeGB });
    }
  }
  const lenientBool = (k: string, fallback: boolean) => { const b = field(o, k); return typeof b === "boolean" ? b : fallback; };
  return compact({
    audioLanguage: optStr(o, "audioLanguage"),
    subtitleLanguages,
    subtitleStyle,
    autoPlayNextEpisode: optBool(o, "autoPlayNextEpisode") ?? d.autoPlayNextEpisode,
    autoPlayCountdown: optBool(o, "autoPlayCountdown") ?? d.autoPlayCountdown,
    defaultResolution: optInt(o, "defaultResolution"),
    oneTapGet: optBool(o, "oneTapGet") ?? d.oneTapGet,
    smartGet,
    episodeAlerts: optBool(o, "episodeAlerts") ?? d.episodeAlerts,
    episodeAlertHour: Math.min(Math.max(optInt(o, "episodeAlertHour") ?? d.episodeAlertHour, 0), 23),
    askForRating: lenientBool("askForRating", d.askForRating),
    skipIntros: lenientBool("skipIntros", d.skipIntros),
    extra: unknownFields(o, SETTINGS_KEYS),
  });
}

/** The entries of `raw` (a file's `seen` or `ratings`) this build has no entry of its own for. */
function unreadEntries(raw: unknown, read: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!isObj(raw)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (!has(read, k)) setOwn(out, k, keptValue(v));
  return Object.keys(out).length > 0 ? out : undefined;
}

function readEntries<T>(raw: unknown, read: (v: unknown) => T | undefined): Record<string, T> {
  const out: Record<string, T> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const item = read(v);
    if (item !== undefined) setOwn(out, k, item);
  }
  return out;
}

export function decodeProfile(text: string): Profile {
  let parsed: unknown;
  try {
    parsed = parseJSONKeepingIDs(text);
  } catch {
    return fail("A profile file is JSON.");
  }
  if (!isObj(parsed)) return fail("A profile file is a JSON object.");
  const o = parsed;
  const isMain = optBool(o, "isMain") ?? false;
  const picture = obj(o.picture, "picture");
  const watchRaw = field(o, "watch");
  const w = watchRaw === undefined ? {} : obj(watchRaw, "watch");
  const kids = isMain ? undefined : readKids(o.kids);
  const kidsPin = isMain ? readPin(o.kidsPin) : undefined;
  const seen = readEntries(o.seen, readMark);
  const ratings = readEntries(o.ratings, readRating);
  const imdbLink = optStr(o, "imdbLink");
  const profile: Profile = {
    version: optInt(o, "version") ?? PROFILE_VERSION,
    id: str(o, "id"),
    name: str(o, "name"),
    picture: compact({ icon: str(picture, "icon"), photoAt: optDate(picture, "photoAt") }),
    isMain,
    createdAt: date(o, "createdAt"),
    identityAt: date(o, "identityAt"),
    updatedAt: date(o, "updatedAt"),
    settings: readSettings(o.settings),
    settingsAt: date(o, "settingsAt"),
    watch: {
      positions: fileIDMap(w, "positions", readPosition),
      hiddenCards: fileIDMap(w, "hiddenCards", (v) => wholeOf(v) ?? fail("A hidden card isn't a whole number.")),
      log: list(w, "log", readLogEntry),
    },
    seen,
    ratings,
    myList: list(o, "myList", readChange),
    followed: list(o, "followed", readChange),
    imdbLinkAt: date(o, "imdbLinkAt"),
    recentSearches: list(o, "recentSearches", (v) => (typeof v === "string" ? v : fail("A search isn't text."))),
    subtitleChoices: fileIDMap(o, "subtitleChoices", readChoice),
  };
  if (imdbLink !== undefined) profile.imdbLink = imdbLink;
  if (kids) profile.kids = kids;
  if (kidsPin) profile.kidsPin = kidsPin;
  const extra = unknownFields(o, PROFILE_KEYS);
  if (extra) profile.extra = extra;
  const unreadSeen = unreadEntries(o.seen, seen);
  if (unreadSeen) profile.unreadSeen = unreadSeen;
  const unreadRatings = unreadEntries(o.ratings, ratings);
  if (unreadRatings) profile.unreadRatings = unreadRatings;
  // A `kids` or `kidsPin` that is there but unreadable is kept as it was (and a Kids profile aged 0 meanwhile).
  if (!isMain && !kids && o.kids !== undefined && o.kids !== null) profile.unreadKids = keptValue(o.kids);
  if (isMain && !kidsPin && o.kidsPin !== undefined && o.kidsPin !== null) profile.unreadKidsPin = keptValue(o.kidsPin);
  return profile;
}

// MARK: - Writing

function writeSettings(s: PersonalSettings): Obj {
  const out: Obj = {
    audioLanguage: s.audioLanguage,
    subtitleLanguage: s.subtitleLanguages[0],
    subtitleLanguages: s.subtitleLanguages,
    subtitleStyle: { background: s.subtitleStyle.background, color: s.subtitleStyle.color, size: s.subtitleStyle.size, typeface: s.subtitleStyle.typeface },
    autoPlayNextEpisode: s.autoPlayNextEpisode,
    autoPlayCountdown: s.autoPlayCountdown,
    defaultResolution: s.defaultResolution,
    oneTapGet: s.oneTapGet,
    smartGet: { resolution: s.smartGet.resolution, maxSizeGB: s.smartGet.maxSizeGB },
    episodeAlerts: s.episodeAlerts,
    episodeAlertHour: s.episodeAlertHour,
    askForRating: s.askForRating,
    skipIntros: s.skipIntros,
  };
  addMissing(out, s.extra);
  return out;
}

/** `extra`'s keys the object doesn't already have. */
function addMissing(out: Obj, extra: Record<string, unknown> | undefined): void {
  if (!extra) return;
  for (const [k, v] of Object.entries(extra)) if (!has(out, k) || out[k] === undefined) setOwn(out, k, v);
}

function writeChange(c: MyListChange): Obj {
  return { title: { ...c.title }, at: fileDate(c.at), removed: c.removed };
}

function writeEntries<T>(entries: Record<string, T>, write: (v: T) => Obj, unread: Record<string, unknown> | undefined): Obj | undefined {
  const out: Obj = {};
  for (const [k, v] of Object.entries(entries)) setOwn(out, k, write(v));
  // This build's own mark or rating of a title replaces one it couldn't read.
  if (unread) for (const [k, v] of Object.entries(unread)) if (!has(out, k)) setOwn(out, k, v);
  return Object.keys(out).length > 0 ? out : undefined;
}

export function encodeProfile(p: Profile): string {
  const dated = <T extends Obj>(o: T, ...keys: string[]): Obj => {
    const out: Obj = { ...o };
    for (const k of keys) if (typeof out[k] === "number") out[k] = fileDate(out[k] as number);
    return out;
  };
  const positions: Obj = {};
  for (const [k, v] of Object.entries(p.watch.positions)) setOwn(positions, sourceKeys.fileKey(Number(k)), dated({ ...v }, "at", "watchedAt", "finishedAt"));
  const hiddenCards: Obj = {};
  for (const [k, v] of Object.entries(p.watch.hiddenCards)) setOwn(hiddenCards, sourceKeys.fileKey(Number(k)), v);
  const choices: Obj = {};
  for (const [k, v] of Object.entries(p.subtitleChoices)) setOwn(choices, sourceKeys.fileKey(Number(k)), { ...v });
  const out: Obj = {
    version: p.version,
    id: p.id,
    name: p.name,
    picture: { icon: p.picture.icon, photoAt: p.picture.photoAt === undefined ? undefined : fileDate(p.picture.photoAt) },
    isMain: p.isMain,
    createdAt: fileDate(p.createdAt),
    identityAt: fileDate(p.identityAt),
    updatedAt: fileDate(p.updatedAt),
    settings: writeSettings(p.settings),
    settingsAt: fileDate(p.settingsAt),
    watch: {
      positions,
      hiddenCards,
      log: p.watch.log.map((e) => dated({ ...e, fileID: e.fileID < 0 ? new BigID(sourceKeys.fileKey(e.fileID)) : e.fileID }, "at")),
    },
    seen: writeEntries(p.seen, (m) => ({ [m.watched ? "watchedAt" : "unwatchedAt"]: fileDate(m.at) }), p.unreadSeen),
    ratings: writeEntries(p.ratings, (r) => ({ v: r.value, at: fileDate(r.at) }), p.unreadRatings),
    kids: p.isMain ? undefined : p.kids ? { birthMonth: p.kids.birthMonth, birthYear: p.kids.birthYear } : p.unreadKids,
    kidsPin: p.isMain ? (p.kidsPin ? { at: fileDate(p.kidsPin.at), hash: p.kidsPin.hash, salt: p.kidsPin.salt } : p.unreadKidsPin) : undefined,
    myList: p.myList.map(writeChange),
    followed: p.followed.map(writeChange),
    imdbLink: p.imdbLink,
    imdbLinkAt: fileDate(p.imdbLinkAt),
    recentSearches: p.recentSearches,
    subtitleChoices: choices,
  };
  addMissing(out, p.extra);
  return canonicalJSON(out);
}

export function newProfile(input: { id?: string; name: string; icon: ProfileIconName; isMain: boolean; settings: PersonalSettings; now: number }): Profile {
  const { now } = input;
  return {
    version: PROFILE_VERSION, id: input.id ?? crypto.randomUUID().toLowerCase(), name: input.name, picture: { icon: input.icon },
    isMain: input.isMain, createdAt: now, identityAt: now, updatedAt: now,
    settings: structuredClone(input.settings), settingsAt: now,
    watch: { positions: {}, hiddenCards: {}, log: [] }, seen: {}, ratings: {}, myList: [], followed: [],
    imdbLinkAt: now, recentSearches: [], subtitleChoices: {},
  };
}

/** Equal ignoring updatedAt (compares the encoded text). */
export function sameContent(a: Profile, b: Profile): boolean {
  return encodeProfile(a) === encodeProfile({ ...b, updatedAt: a.updatedAt });
}

/** As put.io will have it: decode(encode(p)). */
export function asSaved(profile: Profile): Profile {
  return decodeProfile(encodeProfile(profile));
}

// MARK: - Kids

/** A Kids profile: a readable `kids`, or one this build can't read (never treated as unrestricted). */
export const isKidsProfile = (p: Profile): boolean => !p.isMain && (p.kids !== undefined || p.unreadKids !== undefined);

/** Whole years from the 1st of the birth month (local time) to `now`; 0 before then. */
export function kidsAgeOf(info: KidsInfo, now: number): number {
  const first = (year: number) => { const d = new Date(0); d.setFullYear(year, info.birthMonth - 1, 1); d.setHours(0, 0, 0, 0); return d; };
  const born = first(info.birthYear);
  if (Number.isNaN(born.getTime())) return 0;
  let years = new Date(now).getFullYear() - born.getFullYear();
  if (first(born.getFullYear() + years).getTime() > now) years -= 1;
  return Math.max(0, years);
}

/** undefined: not Kids; 0: unreadable kids. */
export function kidsAge(p: Profile, now: number): number | undefined {
  if (!isKidsProfile(p)) return undefined;
  return p.kids ? kidsAgeOf(p.kids, now) : 0;
}

/** A parent PIN is set, even one this build can't read. */
export const hasKidsPin = (p: Profile): boolean => (p.kidsPin ? !isClearedPin(p.kidsPin) : p.unreadKidsPin !== undefined);

/** "No PIN" written down, with its date: the newest record wins a merge, as a set PIN does. */
export const clearedPin = (at: number): KidsPinRecord => ({ salt: "", hash: "", at });
export const isClearedPin = (pin: KidsPinRecord): boolean => pin.salt === "" && pin.hash === "";

/** The one set last (none never wins over one); `b` only when strictly newer. */
export function newestPin(a?: KidsPinRecord, b?: KidsPinRecord): KidsPinRecord | undefined {
  if (!a) return b;
  if (!b) return a;
  return b.at > a.at ? b : a;
}

// MARK: - Merge

const latest = (a: number | undefined, b: number | undefined): number | undefined => (a !== undefined && b !== undefined ? Math.max(a, b) : a ?? b);

/** Per file the newer position, watched at the later date of the two. Positions in a profile file are another
 * device's as far as this one knows. */
function mergePositions(a: Record<string, WatchProgressRecord>, b: Record<string, WatchProgressRecord>): Record<string, WatchProgressRecord> {
  const out: Record<string, WatchProgressRecord> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = has(a, k) ? a[k] : undefined, y = has(b, k) ? b[k] : undefined;
    const kept: WatchProgressRecord = { ...(x && y ? (y.at > x.at ? y : x) : (x ?? y)!) };
    const watchedAt = latest(x?.watchedAt, y?.watchedAt);
    if (watchedAt === undefined) delete kept.watchedAt;
    else kept.watchedAt = watchedAt;
    kept.pending = false;
    kept.source = "otherDevice";
    setOwn(out, k, kept);
  }
  return out;
}

/** The removed cards of two copies. The file doesn't date them: of two marks of one card, the one that says where the
 * video is now (its merged position, or -1 once watched) is the later removal; otherwise `a`'s stays, as in native. */
export function mergeHiddenCards(a: Record<string, number>, b: Record<string, number>, positions: Record<string, WatchProgressRecord>): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const [id, card] of Object.entries(a)) setOwn(merged, id, card);
  for (const [id, card] of Object.entries(b)) {
    const position = has(positions, id) ? positions[id] : undefined;
    const cardNow = position?.finishedAt !== undefined ? -1 : position?.seconds;
    if (!has(merged, id) || card === cardNow) setOwn(merged, id, card);
  }
  return merged;
}

/** Two copies of one profile as one: per part, the newest wins. Ties keep `a`'s. */
export function mergeProfiles(a: Profile, b: Profile, now: number): Profile {
  const [newer, older] = b.updatedAt > a.updatedAt ? [b, a] : [a, b];
  const m = structuredClone(a);
  m.version = Math.max(a.version, b.version);
  m.createdAt = Math.min(a.createdAt, b.createdAt);
  m.updatedAt = newer.updatedAt;
  m.isMain = a.isMain || b.isMain;
  if (b.identityAt > a.identityAt) {
    m.name = b.name; m.picture = structuredClone(b.picture); m.identityAt = b.identityAt;
    setOptional(m, "kids", structuredClone(b.kids));
    setOptional(m, "unreadKids", structuredClone(b.unreadKids));
  }
  if (m.isMain) { delete m.kids; delete m.unreadKids; }
  // The PIN belongs to the main profile; a readable one wins over one this build can't read.
  if (m.isMain) {
    setOptional(m, "kidsPin", structuredClone(newestPin(a.kidsPin, b.kidsPin)));
    if (m.kidsPin) delete m.unreadKidsPin;
    else setOptional(m, "unreadKidsPin", structuredClone(a.unreadKidsPin !== undefined ? a.unreadKidsPin : b.unreadKidsPin));
  } else {
    delete m.kidsPin; delete m.unreadKidsPin;
  }
  if (b.settingsAt > a.settingsAt) { m.settings = structuredClone(b.settings); m.settingsAt = b.settingsAt; }
  if (b.imdbLinkAt > a.imdbLinkAt) { setOptional(m, "imdbLink", b.imdbLink); m.imdbLinkAt = b.imdbLinkAt; }
  m.watch.positions = mergePositions(a.watch.positions, b.watch.positions);
  m.watch.hiddenCards = mergeHiddenCards(a.watch.hiddenCards, b.watch.hiddenCards, m.watch.positions);
  m.watch.log = mergeWatchLog(a.watch.log, b.watch.log);
  m.seen = mergeMarks(a.seen, b.seen, now);
  m.ratings = mergeRatings(a.ratings, b.ratings);
  m.myList = mergeChanges(a.myList, b.myList, now);
  m.followed = mergeChanges(a.followed, b.followed, now);
  m.recentSearches = [...newer.recentSearches];
  const choices: Record<string, SubtitleChoiceRecord> = {};
  for (const source of [newer.subtitleChoices, older.subtitleChoices]) for (const [k, v] of Object.entries(source)) if (!has(choices, k)) setOwn(choices, k, { ...v });
  m.subtitleChoices = choices;
  setOptional(m, "extra", structuredClone(newer.extra ?? older.extra));
  setOptional(m, "unreadSeen", union(newer.unreadSeen, older.unreadSeen));
  setOptional(m, "unreadRatings", union(newer.unreadRatings, older.unreadRatings));
  return m;
}

/** Sets an optional field, or takes it away when there is no value. */
function setOptional<K extends keyof Profile>(p: Profile, key: K, value: Profile[K] | undefined): void {
  if (value === undefined) delete p[key];
  else p[key] = value;
}

/** Two objects of fields as one (`a`'s value for a key both have); undefined when there are none. */
function union(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!b) return a && structuredClone(a);
  if (!a) return structuredClone(b);
  const out: Record<string, unknown> = {};
  for (const source of [a, b]) for (const [k, v] of Object.entries(source)) if (!has(out, k)) setOwn(out, k, structuredClone(v));
  return out;
}
