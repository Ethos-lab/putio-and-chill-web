import type { AgeRating } from "../lib/kids/ageRating";

/** A title's age rating as its board gives it ("PG-13"), outlined; nothing without one. */
export function AgeBadge({ rating }: { rating?: AgeRating }) {
  if (!rating?.certification) return null;
  return <span className="badge-age" title={`Rated ${rating.certification} (${rating.country})`}>{rating.certification}</span>;
}
