/** Text with `{variable}` or `{variable|transform|…}` in it (port of the native RecipeTemplate). Transforms:
 * `keywords` (punctuation out), `upper`, `lower`, `default:<text>`. A variable that's missing or empty, without a
 * default, makes the whole text missing. */
import { searchTitle } from "../../../lib/showTitle";
import { queryIMDbID, searchText, type ReleaseQuery } from "../types";

/** The words to search with: apostrophes dropped ("Grey's" → "Greys"), other punctuation turned into spaces. */
const keywords = (text: string) => text.replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** `encode` is applied to each filled-in value (not to the template's own text). */
export function renderTemplate(text: string, lookup: (name: string) => string | undefined, encode?: (v: string) => string): string | undefined {
  let out = "";
  let rest = text;
  for (;;) {
    const open = rest.indexOf("{");
    if (open < 0) return out + rest;
    out += rest.slice(0, open);
    const close = rest.indexOf("}", open);
    if (close < 0) return out + rest.slice(open);
    const parts = rest.slice(open + 1, close).split("|");
    let value: string | undefined = lookup(parts[0].trim()) || undefined;
    for (const transform of parts.slice(1)) {
      if (transform.startsWith("default:")) {
        if (value === undefined) value = transform.slice("default:".length);
      } else if (transform === "keywords") {
        if (value !== undefined) value = keywords(value);
      } else if (transform === "upper") {
        value = value?.toUpperCase();
      } else if (transform === "lower") {
        value = value?.toLowerCase();
      }
    }
    if (value === undefined) return undefined;
    out += encode ? encode(value) : value;
    rest = rest.slice(close + 1);
  }
}

/** The search's values: `query`, `title`, `imdb`, `imdbDigits`, `year`, `season`, `episode`, `page`. */
export function templateValues(query: ReleaseQuery, page?: number): Record<string, string> {
  const values: Record<string, string> = { query: searchText(query) };
  if (query.kind !== "text") values.title = searchTitle(query.title);
  const imdb = queryIMDbID(query);
  if (imdb) {
    values.imdb = imdb;
    values.imdbDigits = imdb.startsWith("tt") ? imdb.slice(2) : imdb;
  }
  if (query.kind === "movie" && query.year !== undefined) values.year = String(query.year);
  if (query.kind === "episode" || query.kind === "season") values.season = String(query.season);
  if (query.kind === "episode") values.episode = String(query.episode);
  if (page !== undefined) values.page = String(page);
  return values;
}

/** For values going into a URL's path: spaces and other unsafe characters escaped, "/" and ":" kept. */
export function pathEncode(value: string): string {
  return encodeURIComponent(value).replace(/%(?:2F|3A|40|24|26|2B|2C|3B|3D)/g, decodeURIComponent);
}
