/** Searches one source the way its recipe says: JSON APIs and web pages (port of the native RecipeProvider). Knows no
 * site of its own; every address, field and rule comes from the user's search-sources.json. */
import { parseReleaseName, type ParsedRelease } from "../../../lib/releaseName";
import type { TorrentFile } from "../../../lib/releaseSafety";
import { titleWords } from "../../../lib/showTitle";
import { infoHashFromMagnet, makeMagnet, normalizeHash } from "../magnet";
import { anySignal, matchesQuery, queryIMDbID, SourceError, type Release, type ReleaseQuery, type SourceID, type SourceProvider } from "../types";
import { sendRecipeRequest, sourceProxyURL, truncatedError, type RecipeFetcher, type RecipeRequest } from "./fetcher";
import { captures, decodeEntities, fieldNumber, HTMLRow, isWholeNumber, plainText, recipeFields, textSize, type RecipeFields } from "./htmlPicker";
import { pickItems, pickNumber, pickString, type JSONItem } from "./jsonPicker";
import type { RequestRecipe, SourceRecipe, SourcesFile } from "./sourcesFile";
import { pathEncode, renderTemplate, templateValues } from "./template";
import { torznabProvider } from "./torznab";

/** A provider per recipe, in the file's order. */
export function providersFromFile(file: SourcesFile, fetcher: RecipeFetcher): SourceProvider[] {
  return file.sources.map((recipe) => (recipe.type === "torznab" ? torznabProvider(recipe, fetcher) : recipeProvider(recipe, fetcher)));
}

/** JSON and web-page recipes. */
export function recipeProvider(recipe: SourceRecipe, fetcher: RecipeFetcher): SourceProvider {
  // SourceID is a fixed list until the app reads every source from the file.
  const id = recipe.id as SourceID;
  return {
    id,
    async releases(query: ReleaseQuery, signal?: AbortSignal): Promise<Release[]> {
      if (!recipe.kinds.has(query.kind) || (recipe.needsIMDb && !queryIMDbID(query))) return [];
      const hasIMDb = queryIMDbID(query) !== undefined;
      const request = recipe.requests.find((r) => r.hasIMDb === undefined || r.hasIMDb === hasIMDb);
      if (!request) return [];
      const engine = new Engine(recipe, fetcher, query, signal);
      switch (recipe.type) {
        case "json": return engine.json(request);
        case "html": return engine.html(request);
        case "torznab": return [];
      }
    },
  };
}

/** The request with the search filled in, or undefined when it uses a value this search doesn't have. Query items
 * are added in key order; a body's text values are templates, and it's sent as JSON with sorted keys. */
function recipeRequest(recipe: RequestRecipe, values: Record<string, string>, signal?: AbortSignal): RecipeRequest | undefined {
  const lookup = (name: string) => (Object.hasOwn(values, name) ? values[name] : undefined);
  let url = renderTemplate(recipe.url, lookup, pathEncode);
  if (url === undefined) return undefined;
  const keys = Object.keys(recipe.query).sort();
  if (keys.length) {
    const params = new URLSearchParams();
    for (const key of keys) {
      const value = renderTemplate(recipe.query[key], lookup);
      if (value === undefined) return undefined;
      params.append(key, value);
    }
    const [base, hash] = splitHash(url);
    url = `${base}${base.includes("?") ? (/[?&]$/.test(base) ? "" : "&") : "?"}${params}${hash}`;
  }
  // The proxy sends the headers; one that needs a value this search doesn't have still means no request.
  const headers: Record<string, string> = {};
  for (const [key, template] of Object.entries(recipe.headers)) {
    const value = renderTemplate(template, lookup);
    if (value === undefined) return undefined;
    headers[key.toLowerCase()] = value;
  }
  const request: RecipeRequest = { method: recipe.method, url };
  if (recipe.body !== undefined) {
    let missing = false;
    const filled = mapStrings(recipe.body, (text) => {
      const value = renderTemplate(text, lookup);
      if (value === undefined) missing = true;
      return value ?? text;
    });
    if (missing) return undefined;
    request.body = sortedJSON(filled);
    request.contentType = headers["content-type"] ?? "application/json";
  } else if (headers["content-type"]) {
    request.contentType = headers["content-type"];
  }
  const timeout = recipe.timeout === undefined ? undefined : AbortSignal.timeout(recipe.timeout * 1000);
  const signals = [signal, timeout].filter((s): s is AbortSignal => s !== undefined);
  if (signals.length) request.signal = signals.length === 1 ? signals[0] : anySignal(signals);
  return request;
}

function splitHash(url: string): [string, string] {
  const at = url.indexOf("#");
  return at < 0 ? [url, ""] : [url.slice(0, at), url.slice(at)];
}

function mapStrings(value: unknown, transform: (text: string) => string): unknown {
  if (typeof value === "string") return transform(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, transform));
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, transform)]));
  return value;
}

function sortedJSON(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : v));
}

/** Characters left as they are in a file-list address's values (RFC 3986 unreserved). */
const unreservedEncode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** A trimmed text as a lowercase 40-hex info-hash. */
const toHash = (text: string) => normalizeHash(text.trim());

/** A hash, or the hash inside a magnet link (entities decoded first: links in web pages have "&amp;"). */
function hashOrMagnet(text: string): string | undefined {
  const value = decodeEntities(text);
  return value.toLowerCase().startsWith("magnet:") ? infoHashFromMagnet(value) : toHash(value);
}

interface Detail { hash: string; files: TorrentFile[] }

/** One search with one recipe. */
class Engine {
  constructor(readonly recipe: SourceRecipe, readonly fetcher: RecipeFetcher, readonly query: ReleaseQuery, readonly signal?: AbortSignal) {}

  private send(request: RecipeRequest) {
    return sendRecipeRequest(this.recipe.id, this.fetcher, request);
  }

  // MARK: JSON

  async json(request: RequestRecipe): Promise<Release[]> {
    const { pages } = this.recipe;
    const pageNumbers = pages ? Array.from({ length: Math.max(pages.max, 1) }, (_, i) => pages.from + i) : [undefined];
    const items: JSONItem[] = [];
    for (const page of pageNumbers) {
      const filled = recipeRequest(request, templateValues(this.query, page), this.signal);
      if (!filled) return [];
      const response = await this.send(filled);
      let root: unknown;
      try {
        root = JSON.parse(response.text);
      } catch {
        if (response.truncated) throw truncatedError(this.recipe.id);
        throw new SourceError(this.recipe.id as SourceID, "sent something unreadable");
      }
      const found = pickItems(root, this.recipe.results);
      items.push(...found);
      if (pages?.stopBelow !== undefined && found.length < pages.stopBelow) break;
    }
    return items.flatMap((item) => {
      const fields = recipeFields((name) => this.jsonString(item, name), (name) => this.jsonInt(item, name), (path) => pickString(item, path));
      return this.release(fields) ?? [];
    });
  }

  /** A field's text: its template filled from the item, else the first of its paths with text. */
  private jsonString(item: JSONItem, name: string): string | undefined {
    const field = this.recipe.fields[name];
    if (!field) return undefined;
    if (field.template !== undefined) return renderTemplate(field.template, (path) => pickString(item, path));
    for (const path of field.paths) {
      const text = pickString(item, path);
      if (text) return text;
    }
    return undefined;
  }

  private jsonInt(item: JSONItem, name: string): number | undefined {
    const field = this.recipe.fields[name];
    if (!field) return undefined;
    if (field.sizeText || field.template !== undefined) {
      const text = this.jsonString(item, name);
      return text === undefined ? undefined : fieldNumber(field, text);
    }
    for (const path of field.paths) {
      const n = pickNumber(item, path);
      if (n !== undefined) return n;
    }
    return undefined;
  }

  // MARK: Web pages

  async html(request: RequestRecipe): Promise<Release[]> {
    const { rows } = this.recipe;
    const filled = rows && recipeRequest(request, templateValues(this.query), this.signal);
    if (!rows || !filled) return [];
    const response = await this.send(filled);
    const pageRows = response.text.split(rows.split).slice(1).map((html) => new HTMLRow(html, this.recipe));
    if (response.truncated && pageRows.length === 0) throw truncatedError(this.recipe.id);
    const candidates = pageRows.flatMap((row) => {
      const fields = row.fields;
      if (!fields.string("name")) return [];
      const parsed = this.parsed(fields);
      return this.accepts(fields, parsed) ? [{ row, fields, parsed }] : [];
    });

    let details = new Map<string, Detail>();
    const { detail } = this.recipe;
    if (detail) {
      const needed = candidates.filter(({ fields }) => !hashOf(fields.string("infoHash")) && fields.string("magnet") === undefined)
        .sort((a, b) => (b.fields.int("seeders") ?? -1) - (a.fields.int("seeders") ?? -1))
        .slice(0, detail.limit)
        .flatMap(({ fields }) => fields.string("detail") ?? []);
      details = await this.details(needed);
    }
    return candidates.flatMap(({ fields, parsed }) => {
      const path = fields.string("detail");
      const found = path === undefined ? undefined : details.get(path);
      let withHash = fields;
      if (found && !hashOf(fields.string("infoHash"))) {
        withHash = recipeFields((name) => (name === "infoHash" ? found.hash : fields.string(name)), fields.int, fields.raw);
      }
      return this.release(withHash, { parsed, files: found?.files.length ? found.files : undefined }) ?? [];
    });
  }

  /** Detail path → its hash and files, `parallel` at a time. A page that fails or has no hash is left out. */
  private async details(paths: string[]): Promise<Map<string, Detail>> {
    const found = new Map<string, Detail>();
    const parallel = this.recipe.detail?.parallel ?? 1;
    const queue = [...paths];
    const worker = async () => {
      for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
        const detail = await this.readDetail(path);
        if (detail) found.set(path, detail);
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, paths.length) }, worker));
    return found;
  }

  private async readDetail(path: string): Promise<Detail | undefined> {
    const recipe = this.recipe.detail!;
    if (recipe.mustStartWith !== undefined && !path.startsWith(recipe.mustStartWith)) return undefined;
    const url = renderTemplate(recipe.url, (name) => (name === "detail" ? path : undefined));
    if (url === undefined || !isHTTPS(url)) return undefined;
    // One slow page shouldn't use up the whole search's time.
    const timeout = AbortSignal.timeout(recipe.timeout * 1000);
    let html: string;
    try {
      html = (await this.send({ method: "GET", url, signal: this.signal ? anySignal([this.signal, timeout]) : timeout })).text;
    } catch (error) {
      if (this.signal?.aborted) throw error;
      return undefined;
    }
    let hash: string | undefined;
    for (const regex of recipe.infoHash) {
      const match = captures(regex, html)[0];
      hash = match && hashOrMagnet(match.length > 1 ? match[1] : match[0]);
      if (hash) break;
    }
    if (!hash) return undefined;
    const rows = recipe.files;
    const files = rows ? captures(rows.regex, html).flatMap((row): TorrentFile[] => {
      if (row.length <= Math.max(rows.name, rows.size)) return [];
      const name = plainText(row[rows.name]);
      const size = textSize(plainText(row[rows.size]));
      return name && size !== undefined ? [{ name, sizeBytes: size }] : [];
    }) : [];
    return { hash, files };
  }

  // MARK: Building releases

  /** The exclude rules and the match rule. */
  private accepts(fields: RecipeFields, parsed: ParsedRelease): boolean {
    for (const rule of this.recipe.exclude) {
      if ("equals" in rule) {
        if (fields.value(rule.field)?.toLowerCase() === rule.equals.toLowerCase()) return false;
      } else if ("between" in rule) {
        const text = fields.value(rule.field);
        const number = fields.int(rule.field) ?? (text !== undefined && isWholeNumber(text) ? Number(text) : undefined);
        if (number !== undefined && number >= rule.between[0] && number <= rule.between[1]) return false;
      } else {
        const value = fields.value(rule.field);
        if (value !== undefined && rule.in.includes(value)) return false;
      }
    }
    return this.matches(fields, parsed);
  }

  private parsed(fields: RecipeFields): ParsedRelease {
    const parsed = parseReleaseName(fields.string("name") ?? "");
    const rules = this.recipe.parsed;
    if (rules?.title !== undefined) {
      const title = fields.value(rules.title);
      if (title !== undefined) parsed.title = title;
    }
    if (rules?.codec) {
      const value = fields.value(rules.codec.field)?.toLowerCase();
      const mapped = (value !== undefined && Object.hasOwn(rules.codec.map, value) ? rules.codec.map[value] : undefined) ?? rules.codec.fallback;
      if (mapped !== undefined) parsed.codec = mapped;
    }
    return parsed;
  }

  private matches(fields: RecipeFields, parsed: ParsedRelease): boolean {
    const { match } = this.recipe;
    const query = this.query;
    switch (match.mode) {
      case "none":
        return true;
      case "name":
        return matchesQuery(parsed, query);
      case "episodeFields": {
        const season = fields.int("season") ?? parsed.season;
        const episode = fields.int("episode") ?? parsed.episode;
        switch (query.kind) {
          case "episode": return season === query.season && episode === query.episode;
          case "season": {
            const isSeasonPack = parsed.season !== undefined && parsed.episode === undefined;
            return season === query.season && (episode === 0 || episode === undefined || isSeasonPack);
          }
          case "movie": return false;
          case "text": return true;
        }
        break;
      }
      case "titleField": {
        if (match.unlessIMDb && queryIMDbID(query)) return true;
        const found = fields.value(match.title);
        if (query.kind !== "movie" || found === undefined) return false;
        const yearText = match.year === undefined ? undefined : fields.value(match.year);
        const year = yearText !== undefined && isWholeNumber(yearText.trim()) ? Number(yearText) : undefined;
        if (query.year !== undefined && year !== undefined && Math.abs(query.year - year) > 1) return false;
        return titleWords(found).join("") === titleWords(query.title).join("");
      }
    }
  }

  /** The release, or undefined when it has no name, nothing put.io can fetch, or the rules leave it out (web-page
   * rows come already checked, with their parsed name). */
  private release(fields: RecipeFields, checked?: { parsed: ParsedRelease; files?: TorrentFile[] }): Release | undefined {
    const name = fields.string("name") ?? "";
    if (!name) return undefined;
    const parsed = checked?.parsed ?? this.parsed(fields);
    if (!checked && !this.accepts(fields, parsed)) return undefined;
    const magnet = fields.string("magnet") || undefined;
    const infoHash = hashOf(fields.string("infoHash")) ?? (magnet === undefined ? undefined : infoHashFromMagnet(magnet));
    let link: string;
    if (magnet !== undefined) link = magnet;
    else if (infoHash !== undefined) link = makeMagnet(infoHash, fields.string("magnetName") ?? name, this.recipe.trackers);
    else {
      const direct = fields.string("link");
      if (!direct) return undefined;
      link = direct;
    }
    const release: Release = {
      name, link, infoHash, sizeBytes: fields.int("size"), seeders: fields.int("seeders"), sources: [this.recipe.tag], parsed, sourceID: this.recipe.id,
    };
    if (checked?.files) release.files = checked.files;
    const list = this.recipe.fileList;
    if (list) {
      const address = renderTemplate(list.url, (path) => fields.value(path), unreservedEncode);
      if (address !== undefined && isHTTPS(address)) release.fileListURL = sourceProxyURL(this.recipe.id, address);
    }
    return release;
  }
}

const hashOf = (text: string | undefined) => (text === undefined ? undefined : toHash(text));

function isHTTPS(address: string): boolean {
  try {
    return new URL(address).protocol === "https:";
  } catch {
    return false;
  }
}
