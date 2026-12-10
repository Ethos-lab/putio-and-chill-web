/** The welcome screen's background (a port of native's PosterWall): columns of trending posters drifting slowly up and
 * down, dimmed so the words read on top. Still for `prefers-reduced-motion`; the app's gradient until (or unless)
 * posters arrive. Decoration only: hidden from screen readers. Loaded with the welcome flow. */
import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { hasTMDB, image, tmdb } from "../api/tmdb";

/** Wide screens; under 600 px the CSS shows the first 3. */
export const WALL_COLUMNS = 5;
/** At least this many posters a column, so a column is taller than the screen. */
const MIN_PER_COLUMN = 6;

/** As native: each column a run of consecutive posters (wrapping around the list), twice over, so a drift of half its
 * height loops without a seam. */
export function posterColumns(paths: string[], columns: number): string[][] {
  if (paths.length === 0) return [];
  const perColumn = Math.max(Math.floor(paths.length / columns), MIN_PER_COLUMN);
  return Array.from({ length: columns }, (_, column) => {
    const start = (column * perColumn) % paths.length;
    const run = Array.from({ length: perColumn }, (_, i) => paths[(start + i) % paths.length]!);
    return [...run, ...run];
  });
}

/** One full loop of a column: 90–140 s, different for each. */
export const driftSeconds = (column: number): number => 90 + ((column * 23) % 51);
/** Where in its loop a column starts (native offsets each by `column × 97` pt): a negative delay, a share of its loop. */
export const driftDelaySeconds = (column: number): number => 0 - Math.round(driftSeconds(column) * ((column * 0.37) % 1));

export function PosterWall() {
  const trending = useQuery({ queryKey: ["welcome", "trending"], queryFn: () => tmdb.trending("all"), staleTime: 3_600_000, enabled: hasTMDB });
  const paths = (trending.data ?? []).map((item) => item.posterPath).filter((p): p is string => Boolean(p));
  const columns = posterColumns(paths, WALL_COLUMNS);
  return (
    <div className="poster-wall" aria-hidden="true">
      {columns.length > 0 && (
        <div className="poster-wall-columns">
          {columns.map((column, i) => (
            <div key={i} className="poster-wall-column">
              <div className="poster-wall-strip" style={{ "--drift": `${driftSeconds(i)}s`, "--drift-delay": `${driftDelaySeconds(i)}s` } as CSSProperties}>
                {column.map((path, j) => (
                  // w185 on phones; a wide screen's posters are larger, so the sharper size there.
                  <img key={j} src={image(path, "w185")} srcSet={`${image(path, "w185")} 185w, ${image(path, "w342")} 342w`} sizes="(max-width: 599px) 34vw, 21vw" alt="" decoding="async" />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="poster-wall-shade" />
    </div>
  );
}
