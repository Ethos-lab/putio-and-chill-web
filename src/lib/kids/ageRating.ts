/** A title's age rating as its country's board gives it ("PG-13" in the US), from TMDB. */
export interface AgeRating { certification: string; country: string }

export function ageRating(certification: string, country: string): AgeRating {
  return { certification: certification.trim(), country: country.toUpperCase() };
}

/** "en-GB" → "GB"; "fr" or undefined → undefined. */
export function regionOf(language: string | undefined): string | undefined {
  const m = language?.match(/^[A-Za-z]{2,3}[-_]([A-Za-z]{2})\b/);
  return m ? m[1]!.toUpperCase() : undefined;
}

/** This browser's region, from its language. */
export const browserRegion = () => regionOf(typeof navigator === "undefined" ? undefined : navigator.language);

/** The region (when any), then "US", without repeats. */
export function ratingCountries(region: string | undefined): string[] {
  const order: string[] = [];
  const r = region?.toUpperCase();
  if (r) order.push(r);
  if (!order.includes("US")) order.push("US");
  return order;
}

export interface ReleaseDatesRaw {
  results?: { iso_3166_1?: string; release_dates?: { certification?: string; type?: number }[] }[];
}
export interface ContentRatingsRaw { results?: { iso_3166_1?: string; rating?: string }[] }

/** Per country in order: type 3, then 2, then any, non-empty certifications only. */
export function movieAgeRating(raw: ReleaseDatesRaw | undefined, region: string | undefined): AgeRating | undefined {
  for (const country of ratingCountries(region)) {
    const rated = (raw?.results ?? [])
      .filter((c) => c.iso_3166_1?.toUpperCase() === country)
      .flatMap((c) => c.release_dates ?? [])
      .filter((r) => (r.certification ?? "").trim() !== "");
    const best = rated.find((r) => r.type === 3) ?? rated.find((r) => r.type === 2) ?? rated[0];
    if (best) return ageRating(best.certification ?? "", country);
  }
  return undefined;
}

export function showAgeRating(raw: ContentRatingsRaw | undefined, region: string | undefined): AgeRating | undefined {
  for (const country of ratingCountries(region)) {
    const hit = (raw?.results ?? []).find(
      (c) => c.iso_3166_1?.toUpperCase() === country && (c.rating ?? "").trim() !== "",
    );
    if (hit) return ageRating(hit.rating ?? "", country);
  }
  return undefined;
}
