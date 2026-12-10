/** What the title page's ratings line shows (native YourRatingLine): "★ 8 Your rating" (a movie this profile rated),
 * "★ 8 on IMDb" when it has no rating of its own but its IMDb history has one (read-only, movies and shows), and
 * "Rate" for a watched, unrated movie. Shows aren't rated as a whole. The IMDb line and "Rate" can show together. */
export interface RatingLine { mine?: number; imdb?: number; rate: boolean }

export function ratingLine(o: { isMovie: boolean; mine?: number; imdb?: number; watched: boolean }): RatingLine {
  const mine = o.isMovie ? o.mine : undefined;
  return {
    ...(mine !== undefined ? { mine } : {}),
    ...(mine === undefined && o.imdb !== undefined ? { imdb: o.imdb } : {}),
    rate: o.isMovie && mine === undefined && o.watched,
  };
}
