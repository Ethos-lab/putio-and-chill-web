/** A poster image that fails is tried once more after two seconds (a slow CDN edge, a dropped connection), asked past
 * the browser's cache; a second failure shows the title instead. */
export type PosterPhase = "first" | "waiting" | "retry" | "failed";
export const POSTER_RETRY_MS = 2000;

export const afterPosterError = (phase: PosterPhase): PosterPhase => (phase === "first" ? "waiting" : "failed");

export function posterSrc(base: string | undefined, phase: PosterPhase): string | undefined {
  if (!base || phase === "waiting" || phase === "failed") return undefined;
  return phase === "retry" ? `${base}${base.includes("?") ? "&" : "?"}retry=1` : base;
}
