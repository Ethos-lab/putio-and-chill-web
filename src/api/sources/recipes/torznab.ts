/** A Prowlarr or Jackett server, the Torznab API (port of the native TorznabProvider): movies by IMDb id, episodes by
 * IMDb id, season and episode, other searches by text. Results without a magnet link or info-hash are left out: their
 * download link is on the user's server, which put.io can't reach. */
import { parseReleaseName } from "../../../lib/releaseName";
import { searchTitle } from "../../../lib/showTitle";
import { infoHashFromMagnet, makeMagnet, normalizeHash } from "../magnet";
import { matchesQuery, queryIMDbID, SourceError, type Release, type ReleaseQuery, type SourceID, type SourceProvider } from "../types";
import { sendRecipeRequest, truncatedError, type RecipeFetcher } from "./fetcher";
import type { SourceRecipe } from "./sourcesFile";

export function torznabProvider(recipe: SourceRecipe, fetcher: RecipeFetcher): SourceProvider {
  // SourceID is a fixed list until the app reads every source from the file.
  const id = recipe.id as SourceID;
  return {
    id,
    async releases(query: ReleaseQuery, signal?: AbortSignal): Promise<Release[]> {
      const server = recipe.torznab;
      if (!server || !recipe.kinds.has(query.kind) || (recipe.needsIMDb && !queryIMDbID(query))) return [];
      const response = await sendRecipeRequest(recipe.id, fetcher, { method: "GET", url: torznabURL(server, query), signal });
      const answer = readTorznab(response.text);
      if (answer.error !== undefined) throw new SourceError(id, `said “${answer.error}”`);
      if (answer.items === undefined) throw response.truncated ? truncatedError(recipe.id) : new SourceError(id, "sent something unreadable");
      if (response.truncated && answer.items.length === 0) throw truncatedError(recipe.id);
      return answer.items.flatMap((item): Release[] => {
        const name = item.title;
        if (!name) return [];
        const magnet = item.attributes.magneturl ?? [item.link, item.enclosure].find((l) => l?.toLowerCase().startsWith("magnet:"));
        const infoHash = normalizeHash(item.attributes.infohash) ?? (magnet === undefined ? undefined : infoHashFromMagnet(magnet));
        if (!infoHash) return [];
        const parsed = parseReleaseName(name);
        if (!matchesQuery(parsed, query)) return [];
        return [{
          name, link: magnet ?? makeMagnet(infoHash, name, recipe.trackers), infoHash, sizeBytes: item.size ?? whole(item.attributes.size),
          seeders: whole(item.attributes.seeders), sources: [recipe.tag], parsed, sourceID: recipe.id,
        }];
      });
    },
  };
}

const whole = (text: string | undefined) => (text !== undefined && /^[+-]?\d+$/.test(text.trim()) ? Number(text.trim()) : undefined);

/** The server's address with the search: `t=movie|tvsearch|search`, the IMDb id (digits) or the title, the
 * categories. */
export function torznabURL(server: NonNullable<SourceRecipe["torznab"]>, query: ReleaseQuery): string {
  const params = new URLSearchParams();
  if (server.apiKey !== undefined) params.append("apikey", server.apiKey);
  const imdb = queryIMDbID(query);
  const digits = imdb?.startsWith("tt") ? imdb.slice(2) : imdb;
  const categories = (list: number[]) => { if (list.length) params.append("cat", list.join(",")); };
  switch (query.kind) {
    case "movie":
      params.append("t", "movie");
      if (digits) params.append("imdbid", digits);
      else {
        params.append("q", searchTitle(query.title));
        if (query.year !== undefined) params.append("year", String(query.year));
      }
      categories(server.categories.movie);
      break;
    case "episode":
    case "season":
      params.append("t", "tvsearch");
      if (digits) params.append("imdbid", digits);
      else params.append("q", searchTitle(query.title));
      params.append("season", String(query.season));
      if (query.kind === "episode") params.append("ep", String(query.episode));
      categories(server.categories.tv);
      break;
    case "text":
      params.append("t", "search");
      params.append("q", query.text);
      break;
  }
  const at = server.url.indexOf("#");
  const base = at < 0 ? server.url : server.url.slice(0, at);
  return `${base}${base.includes("?") ? "&" : "?"}${params}`;
}

export interface TorznabItem {
  title?: string;
  link?: string;
  enclosure?: string;
  size?: number;
  /** `torznab:attr` / `newznab:attr` values, by lowercase name. */
  attributes: Record<string, string>;
}

/** A Torznab RSS answer: its items, or the server's error; no items when it isn't a feed at all. Read with regexes,
 * so it works the same in the browser, in tests and in a Worker. */
export function readTorznab(text: string): { items?: TorznabItem[]; error?: string } {
  const error = /<error\b([^>]*)>/i.exec(text);
  if (error) {
    const attributes = attributesOf(error[1]);
    return { error: attributes.description ?? `error ${attributes.code ?? ""}` };
  }
  if (!/<(?:rss|channel|feed)\b/i.test(text)) return {};
  const items = [...text.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, body]): TorznabItem => {
    const item: TorznabItem = { attributes: {} };
    const element = (name: string) => {
      const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(body);
      return m ? xmlText(m[1]).trim() : undefined;
    };
    const title = element("title");
    if (title !== undefined) item.title = title;
    const link = element("link");
    if (link !== undefined) item.link = link;
    const size = whole(element("size"));
    if (size !== undefined) item.size = size;
    const enclosure = /<enclosure\b([^>]*)>/i.exec(body);
    const url = enclosure ? attributesOf(enclosure[1]).url : undefined;
    if (url !== undefined) item.enclosure = url;
    for (const [, inside] of body.matchAll(/<(?:torznab|newznab):attr\b([^>]*)>/gi)) {
      const { name, value } = attributesOf(inside);
      if (name !== undefined && value !== undefined) item.attributes[name.toLowerCase()] = value;
    }
    return item;
  });
  return { items };
}

function attributesOf(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, name, double, single] of text.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) found[name] = xmlText(double ?? single);
  return found;
}

/** Element or attribute text: CDATA kept as it is, entities decoded. */
function xmlText(text: string): string {
  return text.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/).map((part) => part.startsWith("<![CDATA[")
    ? part.slice(9, -3)
    : part
      .replace(/&#(\d+);/g, (whole, n: string) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : whole))
      .replace(/&#x([0-9a-f]+);/gi, (whole, n: string) => (parseInt(n, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(n, 16)) : whole))
      .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"))
    .join("");
}
