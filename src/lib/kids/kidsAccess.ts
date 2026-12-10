/** What a Kids profile may see (native `AppModel+Kids.swift`): outside one, everything; inside, a title only once its
 * rating is known and fits the child's age. Fails closed: no title, an unknown or missing rating, "NR", a rating that
 * can't be looked up and age 0 (an unreadable Kids entry) all hide it. */
import type { RatingAnswer, TitleRef } from "./certifications";
import { kidsAllows } from "./kidsFilter";

export type { TitleRef };
export type KidsAccess = "allowed" | "checking" | "hidden";
type Answer = (ref: TitleRef) => RatingAnswer;

/** `age` undefined: not a Kids profile (allowed); `ref` undefined: nothing to check (hidden). */
export function kidsAccess(ref: TitleRef | undefined, age: number | undefined, answer: Answer): KidsAccess {
  if (age === undefined) return "allowed";
  if (!ref) return "hidden";
  const known = answer(ref);
  // Not known: waiting for its lookup, or hidden when none is on its way (no lookup, or a failed one before its retry).
  if (!known.known) return known.unavailable ? "hidden" : "checking";
  return kidsAllows(known.rating, age) ? "allowed" : "hidden";
}

/** The allowed ones, in order (all of them, the same array, outside a Kids profile). */
export function kidsVisible<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined, age: number | undefined, answer: Answer): T[] {
  if (age === undefined) return values as T[];
  return values.filter((v) => kidsAccess(ref(v), age, answer) === "allowed");
}

/** A rating of one of `values` is still being looked up (a list then holds its "nothing here" text and its paging).
 * Never outside a Kids profile. */
export function kidsChecking<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined, age: number | undefined, answer: Answer): boolean {
  if (age === undefined) return false;
  return values.some((v) => kidsAccess(ref(v), age, answer) === "checking");
}

/** A movie's or show's ref. */
export const itemRef = (item: { tmdbID: number; kind: "movie" | "tv" }): TitleRef => ({ tmdbID: item.tmdbID, kind: item.kind });

/** A library file's title (an episode goes by its show); none when the file isn't matched. */
export const matchRef = (match: { tmdbID: number; kind: "movie" | "tv" } | undefined): TitleRef | undefined =>
  match && match.tmdbID > 0 ? itemRef(match) : undefined;
