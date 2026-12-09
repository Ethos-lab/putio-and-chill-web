import type { AgeRating } from "./ageRating";

/** Minimum age per certification, per country (codes uppercase). */
const TABLES: Record<string, Record<string, number>> = {
  US: { G: 0, PG: 8, "PG-13": 13, R: 17, "NC-17": 18, "TV-Y": 0, "TV-G": 0, "TV-Y7": 7, "TV-PG": 8, "TV-14": 14, "TV-MA": 17 },
  GB: { U: 0, PG: 8, "12A": 12, "12": 12, "15": 15, "18": 18, R18: 18 },
  AU: { G: 0, PG: 8, M: 15, "MA15+": 15, "R18+": 18, "X18+": 18 },
  FR: { U: 0, TP: 0, "10": 10, "12": 12, "16": 16, "18": 18 },
  NL: { AL: 0, "6": 6, "9": 9, "12": 12, "14": 14, "16": 16, "18": 18 },
  CA: { G: 0, PG: 8, "14A": 14, "18A": 18, R: 18, A: 18 },
  // Letter-only codes elsewhere (codes with a number go by it: R13, VM14, PG12, FSK 12).
  IE: { G: 0, PG: 8 },
  NZ: { G: 0, PG: 8, M: 16 },
  ES: { A: 0, APTA: 0, TP: 0 },
  IT: { T: 0 },
  BR: { L: 0 },
  JP: { G: 0 },
  SE: { BTL: 0 },
  DK: { A: 0 },
  NO: { A: 0 },
  IN: { U: 0, UA: 12, "U/A": 12, A: 18 },
  KR: { ALL: 0 },
};

/** Never allowed, whatever they contain. */
const UNRATED = new Set(["", "NR", "UNRATED", "NOT RATED"]);

/** The youngest age the rating allows; undefined when unknown. */
export function minimumAge(rating: AgeRating): number | undefined {
  const code = rating.certification.trim().toUpperCase();
  if (UNRATED.has(code)) return undefined;
  const table = Object.hasOwn(TABLES, rating.country.toUpperCase()) ? TABLES[rating.country.toUpperCase()]! : undefined;
  if (table && Object.hasOwn(table, code)) return table[code];
  const digits = code.match(/[0-9]+/);
  return digits ? Number(digits[0]) : undefined;
}

export function kidsAllows(rating: AgeRating | undefined, age: number): boolean {
  if (!rating) return false;
  const minimum = minimumAge(rating);
  return minimum !== undefined && age >= minimum;
}

/** This year back to 17 years ago, newest first. */
export function birthYears(now: number): number[] {
  const year = new Date(now).getFullYear();
  return Array.from({ length: 18 }, (_, i) => year - i);
}
