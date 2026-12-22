/** mymoviz.co "latest movies" / "latest TV shows" (no account needed): server-rendered HTML, newest first, 10 titles a
 * page. MyMoviz doesn't allow browser requests, so this goes through the app's proxy.
 *
 * MyMoviz changes its markup now and then, so a page is read with the first of three ways that finds titles:
 * - rows: the current layout (`<li data-feed-row>` with the English title and year in `en-t` / `en-y`),
 * - cards: the layout before 2026-12-22 (`<a class="mv-card" title="Title 2024">`),
 * - generic: no layout at all, only the item links (`/movies/<id>/<slug>`) in page order, title and year from the slug.
 * Only type imports and ./text here: scripts/check-latest-lists.mjs bundles this file and runs it against the live
 * pages. The iPad app reads MyMoviz the same way; keep the two in step. */
import type { MediaKind } from "../tmdb";
import { decodeEntities, splitYear } from "./text";
import type { ListTitle } from "./titles";

export type MyMovizStrategy = "rows" | "cards" | "generic";

/** Titles on a full MyMoviz page. */
export const MYMOVIZ_PAGE_SIZE = 10;
/** How many titles the latest rows want (pages are read until there are this many). */
export const LATEST_COUNT = 24;

const PROXY = "/proxy/mymoviz";
export const myMovizPaths: Record<MediaKind, string> = { movie: "main/latest-movies", tv: "tvshows/tv-latest" };
const itemPaths: Record<MediaKind, string> = { movie: "movies", tv: "tvshows" };

const IMDB_ID = /tt\d{6,}/;
const ROW_SPAN = 8000;
const LINK_SPAN = 4000;

const title = (kind: MediaKind, name: string, year: number | undefined, imdbID: string | undefined): ListTitle =>
  ({ kind, title: name, year, imdbID, source: "MYMOVIZ" });

/** The current layout: one `<li … data-feed-row …>` per title, read up to its `</li>` (never into the next row). */
function parseRows(html: string, kind: MediaKind): ListTitle[] {
  const starts = [...html.matchAll(/<li\b[^>]*\bdata-feed-row\b[^>]*>/g)];
  return starts.flatMap((match, index) => {
    const start = match.index ?? 0;
    const close = html.indexOf("</li>", start);
    const next = starts[index + 1]?.index ?? html.length;
    const end = Math.min(close < 0 ? html.length : close, next, start + ROW_SPAN);
    const body = html.slice(start, end);
    const text = /class="en-t\b[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(body)?.[1];
    const name = text ? decodeEntities(text.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim() : "";
    if (!name) return [];
    const year = /class="en-y\b[^"]*"[^>]*>\s*\(\s*(\d{4})\s*\)/.exec(body)?.[1];
    return [title(kind, name, year ? Number(year) : undefined, IMDB_ID.exec(body)?.[0])];
  });
}

/** The layout before 2026-12-22: `<a class="mv-card" title="Title 2024">` with the poster (and its IMDb id) inside. */
function parseCards(html: string, kind: MediaKind): ListTitle[] {
  const found = [...html.matchAll(/<a class="mv-card"[^>]*\btitle="([^"]+)"/g)];
  return found.flatMap((match, index) => {
    const label = decodeEntities(match[1]).trim();
    // The IMDb id sits in this card's poster URL, before the next card starts.
    const start = match.index ?? 0;
    const end = found[index + 1]?.index ?? html.length;
    const body = html.slice(start, Math.min(end, start + 1500));
    const [name, year] = splitYear(label);
    return name ? [title(kind, name, year, IMDB_ID.exec(body)?.[0])] : [];
  });
}

/** "crappy-birthday-to-you-2026" → ["Crappy Birthday To You", 2026]; no trailing year → undefined. */
export function slugTitle(slug: string): [string, number | undefined] {
  let text = slug;
  try {
    text = decodeURIComponent(slug);
  } catch {
    // A broken escape: the slug as it is.
  }
  const words = text.split("-").filter(Boolean);
  let year: number | undefined;
  if (words.length > 1 && /^(?:19|20)\d{2}$/.test(words[words.length - 1])) year = Number(words.pop());
  return [words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "), year];
}

/** Any layout: the item links in page order, each item once. The list comes first on the page and later sections are
 * other lists, so only the first page's worth is taken. */
function parseGeneric(html: string, kind: MediaKind): ListTitle[] {
  const link = new RegExp(`href="/${itemPaths[kind]}/(\\d+)/([^"?#/]*)[^"]*"`, "g");
  const items: { id: string; slug: string; at: number }[] = [];
  for (const match of html.matchAll(link)) {
    if (items.some((i) => i.id === match[1])) continue;
    items.push({ id: match[1], slug: match[2], at: match.index ?? 0 });
    // One more than a page: its link ends the last item's stretch.
    if (items.length > MYMOVIZ_PAGE_SIZE) break;
  }
  return items.slice(0, MYMOVIZ_PAGE_SIZE).flatMap((item, index) => {
    const end = Math.min(items[index + 1]?.at ?? html.length, item.at + LINK_SPAN);
    const [name, year] = slugTitle(item.slug);
    return name ? [title(kind, name, year, IMDB_ID.exec(html.slice(item.at, end))?.[0])] : [];
  });
}

const strategies: [MyMovizStrategy, (html: string, kind: MediaKind) => ListTitle[]][] = [
  ["rows", parseRows],
  ["cards", parseCards],
  ["generic", parseGeneric],
];

/** A page's titles and the way they were read (undefined when no way found any). */
export function parseMyMovizPage(html: string, kind: MediaKind): { strategy: MyMovizStrategy | undefined; titles: ListTitle[] } {
  for (const [strategy, parse] of strategies) {
    const titles = parse(html, kind);
    if (titles.length) return { strategy, titles };
  }
  return { strategy: undefined, titles: [] };
}

export const parseMyMoviz = (html: string, kind: MediaKind): ListTitle[] => parseMyMovizPage(html, kind).titles;

/** Page `page` of a latest list: the list itself, then `?p=2`, `?p=3`… */
export function myMovizPageURL(kind: MediaKind, page: number, base = PROXY): string {
  return `${base}/${myMovizPaths[kind]}${page > 1 ? `?p=${page}` : ""}`;
}

async function proxyPage(url: string): Promise<string> {
  const response = await fetch(url, { headers: { Accept: "text/html", "Accept-Language": "en" } });
  if (!response.ok) throw new Error(`MyMoviz ${response.status}`);
  return response.text();
}

/** The newest `LATEST_COUNT`, page after page, stopping at a short page. The first page must give titles (else this
 * throws and the row keeps what it had); a later page that fails just ends the list there. */
export async function myMovizLatest(kind: MediaKind, fetchPage: (url: string) => Promise<string> = proxyPage): Promise<ListTitle[]> {
  const titles: ListTitle[] = [];
  for (let page = 1; titles.length < LATEST_COUNT; page++) {
    let found: ListTitle[];
    if (page === 1) {
      found = parseMyMoviz(await fetchPage(myMovizPageURL(kind, page)), kind);
      if (!found.length) throw new Error("MyMoviz: no titles on the page");
    } else {
      try {
        found = parseMyMoviz(await fetchPage(myMovizPageURL(kind, page)), kind);
      } catch {
        break;
      }
    }
    titles.push(...found);
    if (found.length < MYMOVIZ_PAGE_SIZE) break;
  }
  return titles.slice(0, LATEST_COUNT);
}
