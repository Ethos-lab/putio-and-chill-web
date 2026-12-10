import type { CatalogItem, MediaKind } from "../api/tmdb";
import type { TitleMark, TitleRating } from "./profiles/profileFile";
import { parseTitleKey } from "./profiles/titleMarks";
import type { WatchedTitle } from "./watchHistory/watched";

/** "Surprise me": a random well-rated pick for a mood, avoiding recent repeats and what's been seen (watched, marked
 * seen or rated; refiltered when that changes, with the unshown matches kept in reserve). "Blast from the Past": a
 * favorite from what was watched, which is never refiltered. Ported from the iPhone app's SurpriseModel and Mood
 * (AMDBKit/Discovery.swift); the network call is passed in so this stays testable. */

export type MoodID = "anything" | "laugh" | "thrill" | "feelGood" | "mindBending" | "cry" | "scare";

export interface Mood {
  id: MoodID;
  title: string;
  emoji: string;
  /** TMDB genre ids, OR-ed. Movie and TV genre lists differ, so each kind has its own. */
  genres: Record<MediaKind, number[]>;
}

export const moods: readonly Mood[] = [
  { id: "anything", title: "Anything", emoji: "🎲", genres: { movie: [], tv: [] } },
  { id: "laugh", title: "Laugh", emoji: "😂", genres: { movie: [35], tv: [35] } },
  { id: "thrill", title: "Thrill", emoji: "⚡️", genres: { movie: [53, 28], tv: [10759, 80] } },
  { id: "feelGood", title: "Feel good", emoji: "🥰", genres: { movie: [10751, 10749, 16], tv: [10751, 16] } },
  { id: "mindBending", title: "Mind-bending", emoji: "🌀", genres: { movie: [878, 9648], tv: [10765, 9648] } },
  { id: "cry", title: "Cry", emoji: "😢", genres: { movie: [18], tv: [18] } },
  // TMDB has no horror genre for TV; mystery is the iPhone app's stand-in.
  { id: "scare", title: "Scare me", emoji: "👻", genres: { movie: [27], tv: [9648] } },
];

/** A mood from a URL value, falling back to Anything. */
export const moodByID = (id: string | null | undefined): Mood => moods.find((m) => m.id === id) ?? moods[0];

/** Lowest TMDB rating a pick can have, and the votes needed for that rating to count. */
export const MIN_RATING = 6.5;
export const MIN_VOTES = 500;
/** How many recent picks to avoid repeating, and how many "Not feeling it?" options to offer. */
const RECENT_LIMIT = 20;
const ALTERNATIVES = 6;
/** Only the first pages of popular matches: further down, the picks get obscure. */
const MAX_PAGE = 10;

/** The /discover query for one page of a mood: popular first, rating and vote thresholds, genres OR-ed. */
export function discoverQuery(kind: MediaKind, mood: Mood, page: number): Record<string, string> {
  const query: Record<string, string> = {
    sort_by: "popularity.desc",
    "vote_average.gte": MIN_RATING.toFixed(1),
    "vote_count.gte": String(MIN_VOTES),
    page: String(page),
  };
  const genres = mood.genres[kind];
  if (genres.length) query.with_genres = genres.join("|");
  return query;
}

export interface DiscoverPage {
  items: CatalogItem[];
  totalPages: number;
}

export type SurpriseMode = "surprise" | "blast";

export interface SurpriseState {
  pick?: CatalogItem;
  /** Other good matches for the same mood. */
  alternatives: CatalogItem[];
  /** Matches not shown: what a seen pick or alternative is replaced with. */
  reserve: CatalogItem[];
  /** Keys of recent picks, oldest first. */
  recent: string[];
  /** Nothing matched the mood. */
  empty: boolean;
  /** Blast from the Past knows nothing watched at all. */
  knowsNothing: boolean;
  /** A Blast from the Past roll: picks come from what was watched, so it's never refiltered. */
  blast: boolean;
}

export const initialSurprise: SurpriseState = { alternatives: [], reserve: [], recent: [], empty: false, knowsNothing: false, blast: false };

export const itemKey = (item: Pick<CatalogItem, "kind" | "tmdbID">) => `${item.kind}-${item.tmdbID}`;

/** A whole number in 0..<count. */
export type Random = (count: number) => number;
const defaultRandom: Random = (count) => Math.floor(Math.random() * count);

const remember = (recent: string[], key: string) => [...recent.filter((k) => k !== key), key].slice(-RECENT_LIMIT);

/** Random pages tried for one with something unseen. */
const PAGE_TRIES = 3;
/** Blast's favorites: rated this or more (or unrated), and last seen over a year ago (or never dated). */
const FAVORITE_RATING = 7;
const YEAR_MS = 365 * 24 * 60 * 60_000;

const unique = (items: CatalogItem[]) => {
  const keys = new Set<string>();
  return items.filter((i) => (keys.has(itemKey(i)) ? false : (keys.add(itemKey(i)), true)));
};

/** Rolls a new pick: page 1 tells how many pages there are, then up to three random pages among the first ten are
 * tried for one with something not in `seen`; otherwise page 1's unseen titles are the pool (native `rollSurprise`).
 * A random page with no titles at all ends the search. Throws when page 1 can't be loaded; a failed later page counts
 * as a miss. `admit` narrows the pool (a Kids profile: only titles rated for the child's age, once their ratings are
 * in). */
export async function roll(state: SurpriseState, loadPage: (page: number) => Promise<DiscoverPage>, random: Random = defaultRandom,
  admit?: (items: CatalogItem[]) => Promise<CatalogItem[]>, seen: ReadonlySet<string> = new Set()): Promise<SurpriseState> {
  const unseen = (items: CatalogItem[]) => items.filter((i) => !seen.has(itemKey(i)));
  const first = await loadPage(1);
  const pages = Math.max(1, Math.min(first.totalPages, MAX_PAGE));
  let pool = unseen(first.items);
  for (let tries = 0; tries < PAGE_TRIES; tries++) {
    const page = 1 + random(pages);
    const other = page > 1 ? await loadPage(page).catch(() => undefined) : undefined;
    if (other) {
      const fresh = unseen(other.items);
      if (fresh.length) { pool = fresh; break; }
      if (!other.items.length) break;
    } else if (pool.length || first.totalPages <= 1) {
      break;
    }
  }
  if (admit) pool = await admit(pool);
  return present({ ...state, blast: false, knowsNothing: false }, pool, [], random);
}

/** A pick from `items` (not a recent one while others are left); up to six alternatives with a backdrop, topped up
 * from `more`; everything else kept in reserve. */
export function present(state: SurpriseState, items: CatalogItem[], more: CatalogItem[], random: Random = defaultRandom): SurpriseState {
  const fresh = items.filter((i) => !state.recent.includes(itemKey(i)));
  const candidates = fresh.length ? fresh : items;
  if (!candidates.length) return { ...state, pick: undefined, alternatives: [], reserve: [], empty: true };
  const pick = candidates[random(candidates.length)];
  const alternatives = sample(candidates.filter((i) => itemKey(i) !== itemKey(pick) && i.backdropPath), ALTERNATIVES, random);
  const candidateKeys = new Set(candidates.map(itemKey));
  const extra = sample(unique(more).filter((i) => !candidateKeys.has(itemKey(i)) && i.backdropPath), ALTERNATIVES - alternatives.length, random);
  const shown = new Set([pick, ...alternatives, ...extra].map(itemKey));
  const reserve = unique([...candidates, ...more]).filter((i) => !shown.has(itemKey(i)));
  return { ...state, pick, alternatives: [...alternatives, ...extra], reserve, recent: remember(state.recent, itemKey(pick)), empty: false };
}

/** What counts as seen changed (Seen it, the IMDb history arrived, a rating): a seen pick gives way to the first
 * alternative (else the reserve); seen alternatives go, topped up from the reserve. Blast picks stay. The same state
 * when nothing shown is seen. */
export function refilter(state: SurpriseState, seen: ReadonlySet<string>): SurpriseState {
  if (state.blast || !state.pick) return state;
  const isSeen = (i: CatalogItem) => seen.has(itemKey(i));
  if (!isSeen(state.pick) && !state.alternatives.some(isSeen)) return state;
  let pick: CatalogItem = state.pick;
  let alternatives = state.alternatives.filter((i) => !isSeen(i));
  let reserve = state.reserve.filter((i) => !isSeen(i));
  let recent = state.recent;
  if (isSeen(pick)) {
    const next = alternatives[0] ?? reserve[0];
    if (!next) return { ...state, pick: undefined, alternatives: [], reserve: [], empty: true };
    if (alternatives.length) alternatives = alternatives.slice(1);
    else reserve = reserve.slice(1);
    pick = next;
    recent = remember(recent, itemKey(pick));
  }
  const topUp = reserve.filter((i) => i.backdropPath).slice(0, Math.max(0, ALTERNATIVES - alternatives.length));
  const used = new Set(topUp.map(itemKey));
  return { ...state, pick, alternatives: [...alternatives, ...topUp], reserve: reserve.filter((i) => !used.has(itemKey(i))), recent, empty: false };
}

/** The page's use of `refilter`: "reroll" when it took the last shown pick away (native rolls again then), else the
 * new state. */
export function afterRefilter(prev: SurpriseState, seen: ReadonlySet<string>): SurpriseState | "reroll" {
  const next = refilter(prev, seen);
  return prev.pick && !next.pick ? "reroll" : next;
}

/** Blast from the Past: a favorite from what was watched to the end, for the mood and kind. */
export async function rollBlast(state: SurpriseState, watched: WatchedTitle[], mood: Mood, kind: MediaKind, now: number,
  random: Random = defaultRandom, admit?: (items: CatalogItem[]) => Promise<CatalogItem[]>): Promise<SurpriseState> {
  const base: SurpriseState = { ...state, blast: true, knowsNothing: false };
  const finished = watched.filter((w) => w.finished);
  if (!finished.length) return { ...base, pick: undefined, alternatives: [], reserve: [], empty: true, knowsNothing: true };
  const genres = mood.genres[kind];
  const matching = finished.filter((w) => w.title.kind === kind && (!genres.length || (w.title.genreIDs ?? []).some((g) => genres.includes(g))));
  const favorites = matching.filter((w) => (w.rating ?? FAVORITE_RATING) >= FAVORITE_RATING && (w.lastSeen === undefined || w.lastSeen < now - YEAR_MS));
  let items = (favorites.length ? favorites : matching).map((w) => w.title);
  let more = matching.map((w) => w.title);
  if (admit) { items = await admit(items); more = await admit(more); }
  return present(base, items, more, random);
}

export const BLAST_EXPLAINED = "Blast from the past picks from what you've watched: your IMDb ratings and check-ins (connect your IMDb profile in Settings, with ratings public) and what you've played here.";

/** The page's words for each mode (native SurprisePage). */
export function surpriseText(mode: SurpriseMode, state: Pick<SurpriseState, "knowsNothing">) {
  const blast = mode === "blast";
  return {
    eyebrow: blast ? "BLAST FROM THE PAST" : "SURPRISE ME",
    label: blast ? "FROM YOUR PAST · " : "TONIGHT'S PICK · ",
    watch: blast ? "Watch Again" : "Watch This",
    emptyTitle: !blast ? "Nothing matched that mood" : state.knowsNothing ? "Nothing watched yet" : "Nothing you've watched fits that mood",
    emptyDetail: blast && state.knowsNothing ? BLAST_EXPLAINED : "Try another mood or switch between movies and series.",
  };
}

/** Under a Blast pick: why it's offered. */
export function blastNote(w: WatchedTitle | undefined): string | undefined {
  if (!w) return undefined;
  const year = w.lastSeen !== undefined ? new Date(w.lastSeen).getFullYear() : undefined;
  if (w.rating !== undefined) return year !== undefined ? `You rated it ${w.rating} in ${year}` : `You rated it ${w.rating}`;
  return year !== undefined ? `You watched it in ${year}` : "You've seen it";
}

/** Makes an alternative the pick; the old pick takes its place in the list. */
export function choose(state: SurpriseState, item: CatalogItem): SurpriseState {
  const index = state.alternatives.findIndex((i) => itemKey(i) === itemKey(item));
  if (!state.pick || index < 0) return state;
  const alternatives = [...state.alternatives];
  alternatives[index] = state.pick;
  return { ...state, pick: item, alternatives, recent: remember(state.recent, itemKey(item)) };
}

function sample<T>(items: T[], count: number, random: Random): T[] {
  const pool = [...items];
  const result: T[] = [];
  while (result.length < count && pool.length) result.push(pool.splice(random(pool.length), 1)[0]);
  return result;
}

/** Everything Surprise Me shouldn't offer: titles watched (here or on IMDb), watched marks (an episode's counts for its
 * show), and rated titles. */
export function surpriseSeen(watched: WatchedTitle[], marks: Readonly<Record<string, TitleMark>>, ratings: Readonly<Record<string, TitleRating>>): Set<string> {
  const seen = new Set(watched.map((w) => itemKey(w.title)));
  const add = (key: string) => {
    const t = parseTitleKey(key);
    if (t) seen.add(itemKey(t));
  };
  for (const [key, mark] of Object.entries(marks)) if (mark.watched) add(key);
  for (const [key, rating] of Object.entries(ratings)) if (rating.value !== null) add(key);
  return seen;
}

/** The mark "Seen it" writes: the whole show for a series (native's `t:` key), the movie for a film. */
export const seenItKey = (item: Pick<CatalogItem, "kind" | "tmdbID">) => (item.kind === "tv" ? `t:${item.tmdbID}` : `m:${item.tmdbID}`);
