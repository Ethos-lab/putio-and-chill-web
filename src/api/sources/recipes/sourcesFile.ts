/** The user's search sources: recipes read from `search-sources.json` in their put.io (port of the native
 * SourcesFile). The app has no sources of its own; every site, its address and how to read its answers come from this
 * file. */

export const SOURCES_FILE_NAME = "search-sources.json";
export const MAX_SOURCES = 30;

export type QueryKind = "movie" | "episode" | "season" | "text";
const QUERY_KINDS: QueryKind[] = ["movie", "episode", "season", "text"];

export interface RequestRecipe {
  method: "GET" | "POST";
  url: string;
  query: Record<string, string>;
  /** Kept as written (a POST body with templates in its strings). */
  body?: unknown;
  headers: Record<string, string>;
  timeout?: number;
  /** false: a redirect is an error instead of being followed. */
  redirects: boolean;
  /** Only for searches with (true) or without (false) an IMDb id. */
  hasIMDb?: boolean;
}

/** How to get one value from a result: JSON paths (tried in order) or a template; or, in a web page, a regex. */
export interface FieldRecipe {
  paths: string[];
  template?: string;
  regex?: string;
  group: number;
  /** `firstWithText`: the group that has to have text (default: `group`). */
  textGroup?: number;
  /** A size: the group with the unit ("GB"). */
  unitGroup?: number;
  /** Tags removed, entities decoded, whitespace collapsed. */
  text: boolean;
  /** The first match whose text isn't empty, not just the first match. */
  firstWithText: boolean;
  /** Search only after this other field's match. */
  after?: string;
  /** The value is a size in words ("3.1 GB"), not bytes. */
  sizeText: boolean;
}

export type ExcludeRule = { field: string; equals: string } | { field: string; between: [number, number] } | { field: string; in: string[] };

export type MatchRule =
  /** The release name is parsed and has to be what was searched for. */
  | { mode: "name" }
  /** The `season` and `episode` fields (else the parsed name) have to be the ones searched for. */
  | { mode: "episodeFields" }
  /** The `title` field (and `year`, ±1) have to be the movie's. `unlessIMDb`: not checked when searched by IMDb id. */
  | { mode: "titleField"; title: string; year?: string; unlessIMDb: boolean }
  | { mode: "none" };

export interface SourceRecipe {
  id: string;
  /** Shown in Settings. */
  name: string;
  /** The short tag shown on each version. */
  tag: string;
  type: "json" | "html" | "torznab";
  /** Which searches it answers. */
  kinds: Set<QueryKind>;
  /** Skip searches for titles without an IMDb id. */
  needsIMDb: boolean;
  /** The first one whose `hasIMDb` fits the search is used. */
  requests: RequestRecipe[];
  /** The template variable `{page}` counts from `from`; stop when a page has fewer than `stopBelow` results. */
  pages?: { param?: string; from: number; max: number; stopBelow?: number };
  /** JSON: the path to the list of results (none: the answer is the list). */
  results?: string;
  /** HTML: where each result row starts. */
  rows?: { split: string };
  fields: Record<string, FieldRecipe>;
  exclude: ExcludeRule[];
  match: MatchRule;
  parsed?: { title?: string; codec?: { field: string; map: Record<string, string>; fallback?: string } };
  /** Where a release's file list can be read later, and how. */
  fileList?: { url: string; files?: string; name: string; size: string };
  /** A follow-up page for results without an info-hash. */
  detail?: {
    url: string;
    mustStartWith?: string;
    limit: number;
    parallel: number;
    timeout: number;
    infoHash: string[];
    files?: { regex: string; name: number; size: number };
  };
  torznab?: { url: string; apiKey?: string; categories: { movie: number[]; tv: number[] } };
  /** Trackers added to magnet links built from an info-hash (the file's "trackers" list). */
  trackers: string[];
}

export interface SourceProblem {
  sourceID?: string;
  message: string;
  /** 1-based line where the recipe starts in the file, when it could be found. */
  line?: number;
}

export interface SourcesFile {
  sources: SourceRecipe[];
  /** Recipes that were left out, and why. */
  problems: SourceProblem[];
}

export class SourcesFileError extends Error {
  constructor(message: string, readonly line?: number) {
    super(message);
    this.name = "SourcesFileError";
  }
}

/** The field names a recipe can fill. */
const FIELD_NAMES = new Set(["name", "magnetName", "infoHash", "magnet", "link", "size", "seeders", "leechers", "season", "episode", "category", "id", "detail", "title", "year"]);

/** Reads the file. A broken file throws; a broken recipe is left out and listed in `problems`. */
export function decodeSourcesFile(text: string): SourcesFile {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    const line = lineOf(text, syntaxErrorIndex(text));
    throw new SourcesFileError(`${SOURCES_FILE_NAME} isn't valid JSON` + (line === undefined ? "." : ` (line ${line}).`), line);
  }
  if (!isObject(root)) throw new SourcesFileError(`${SOURCES_FILE_NAME} should start with { "version": 1, "sources": [ … ] }.`);
  const version = typeof root.version === "number" ? Math.trunc(root.version) : undefined;
  if (version !== 1) throw new SourcesFileError(`${SOURCES_FILE_NAME} has version ${version ?? "missing"}; this app reads version 1.`);
  const extra = Object.keys(root).find((k) => !["version", "sources", "trackers"].includes(k));
  if (extra !== undefined) throw new SourcesFileError(`${SOURCES_FILE_NAME} has an unknown key “${extra}”.`);
  if (!Array.isArray(root.sources)) throw new SourcesFileError(`${SOURCES_FILE_NAME} has no "sources" list.`);
  let trackers: string[] = [];
  if (root.trackers !== undefined && root.trackers !== null) {
    const list = root.trackers;
    const ok = Array.isArray(list) && list.every((t) => typeof t === "string" && /^(udp|https?|wss):\/\//i.test(t));
    if (!ok) throw new SourcesFileError(`"trackers" in ${SOURCES_FILE_NAME} should be a list of udp://, http://, https:// or wss:// addresses.`);
    trackers = list as string[];
  }

  const file: SourcesFile = { sources: [], problems: [] };
  let cursor = 0;
  root.sources.forEach((element, index) => {
    const fallbackID = isObject(element) && typeof element.id === "string" ? element.id : undefined;
    const found = fallbackID === undefined ? undefined : recipeStart(text, fallbackID, cursor);
    if (found !== undefined) cursor = found;
    const line = found === undefined ? undefined : lineOf(text, found);
    const fail = (sourceID: string | undefined, message: string) => file.problems.push({ sourceID, message, ...(line === undefined ? {} : { line }) });
    let recipe: SourceRecipe;
    try {
      recipe = readRecipe(new Reader(element, `source ${index + 1}`));
    } catch (error) {
      if (!(error instanceof RecipeError)) throw error;
      fail(fallbackID, error.message);
      return;
    }
    recipe.trackers = trackers;
    if (file.sources.some((s) => s.id === recipe.id)) fail(recipe.id, `Another source already uses the id “${recipe.id}”.`);
    else if (file.sources.length >= MAX_SOURCES) fail(recipe.id, `Only ${MAX_SOURCES} sources can be used.`);
    else file.sources.push(recipe);
  });
  return file;
}

/** Every host a recipe may reach: its request URLs', detail URL's, file-list URL's and Torznab URL's hosts. Lowercase. */
export function recipeHosts(recipe: SourceRecipe): Set<string> {
  const urls = [...recipe.requests.map((r) => r.url), recipe.detail?.url, recipe.fileList?.url, recipe.torznab?.url];
  const hosts = new Set<string>();
  for (const url of urls) if (url) hosts.add(hostOf(url, "recipe"));
  return hosts;
}

// MARK: Locating things in the text

const lineOf = (text: string, index: number | undefined): number | undefined => {
  if (index === undefined) return undefined;
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
};

/** The index where a recipe's object starts: the "{" before its `"id": "<id>"`, searching on from `from`. */
function recipeStart(text: string, id: string, from: number): number | undefined {
  const pattern = new RegExp(`"id"\\s*:\\s*${JSON.stringify(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g");
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return undefined;
  const open = text.lastIndexOf("{", match.index);
  return open < 0 ? match.index : open;
}

/** Where the first syntax error is (JSON.parse's messages don't always say). */
function syntaxErrorIndex(text: string): number | undefined {
  let i = 0;
  const fail = (): never => {
    throw i;
  };
  const space = () => {
    while (i < text.length && " \t\n\r".includes(text[i])) i++;
  };
  const literal = (word: string) => {
    if (!text.startsWith(word, i)) fail();
    i += word.length;
  };
  const string = () => {
    i++;
    for (;;) {
      const c = text[i];
      if (c === undefined || c < " ") fail();
      if (c === '"') return void i++;
      if (c === "\\") {
        const e = text[i + 1];
        if (e === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) i += 6;
        else if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2;
        else (i += 1, fail());
      } else i++;
    }
  };
  const number = () => {
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (!m) fail();
    i += m![0].length;
  };
  const value = (): void => {
    space();
    const c = text[i];
    if (c === "{") {
      i++;
      space();
      if (text[i] === "}") return void i++;
      for (;;) {
        space();
        if (text[i] !== '"') fail();
        string();
        space();
        if (text[i] !== ":") fail();
        i++;
        value();
        space();
        if (text[i] === ",") i++;
        else if (text[i] === "}") return void i++;
        else fail();
      }
    } else if (c === "[") {
      i++;
      space();
      if (text[i] === "]") return void i++;
      for (;;) {
        value();
        space();
        if (text[i] === ",") i++;
        else if (text[i] === "]") return void i++;
        else fail();
      }
    } else if (c === '"') string();
    else if (c === "t") literal("true");
    else if (c === "f") literal("false");
    else if (c === "n") literal("null");
    else number();
  };
  try {
    value();
    space();
    if (i < text.length) fail();
  } catch (at) {
    return typeof at === "number" ? at : undefined;
  }
  return undefined;
}

// MARK: Reading

class RecipeError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A JSON object being read: remembers which keys were used, so a misspelled one is reported instead of ignored. */
class Reader {
  readonly object: Record<string, unknown>;
  private used = new Set<string>();

  constructor(value: unknown, readonly place: string) {
    if (!isObject(value)) throw new RecipeError(`${place} should be an object { … }.`);
    this.object = value;
  }

  value(key: string): unknown {
    this.used.add(key);
    const value = this.object[key];
    return value === null ? undefined : value;
  }

  string(key: string): string | undefined {
    const value = this.value(key);
    if (value === undefined) return undefined;
    if (typeof value !== "string") throw new RecipeError(`“${key}” in ${this.place} should be text.`);
    return value;
  }

  required(key: string): string {
    const text = this.string(key);
    if (!text) throw new RecipeError(`${this.place} needs “${key}”.`);
    return text;
  }

  double(key: string): number | undefined {
    const value = this.value(key);
    if (value === undefined) return undefined;
    if (typeof value !== "number") throw new RecipeError(`“${key}” in ${this.place} should be a number.`);
    return value;
  }

  int(key: string): number | undefined {
    const n = this.double(key);
    return n === undefined ? undefined : Math.trunc(n);
  }

  bool(key: string): boolean | undefined {
    const value = this.value(key);
    if (value === undefined) return undefined;
    if (typeof value !== "boolean") throw new RecipeError(`“${key}” in ${this.place} should be true or false.`);
    return value;
  }

  strings(key: string): string[] | undefined {
    const value = this.value(key);
    if (value === undefined) return undefined;
    if (typeof value === "string") return [value];
    if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) throw new RecipeError(`“${key}” in ${this.place} should be a list of text.`);
    return value as string[];
  }

  ints(key: string): number[] | undefined {
    const value = this.value(key);
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || !value.every((v) => typeof v === "number")) throw new RecipeError(`“${key}” in ${this.place} should be a list of numbers.`);
    return (value as number[]).map(Math.trunc);
  }

  dictionary(key: string): Record<string, string> | undefined {
    const value = this.value(key);
    if (value === undefined) return undefined;
    if (!isObject(value)) throw new RecipeError(`“${key}” in ${this.place} should be an object { … }.`);
    const result: Record<string, string> = {};
    for (const [name, element] of Object.entries(value)) {
      if (typeof element === "string") result[name] = element;
      else if (typeof element === "number") result[name] = String(element);
      else throw new RecipeError(`“${name}” in ${key} of ${this.place} should be text.`);
    }
    return result;
  }

  child(key: string): Reader | undefined {
    const value = this.value(key);
    return value === undefined ? undefined : new Reader(value, `${key} of ${this.place}`);
  }

  /** Fails on any key that wasn't read. */
  finish(): void {
    const unknown = Object.keys(this.object).sort().find((k) => !this.used.has(k));
    if (unknown !== undefined) throw new RecipeError(`Unknown key “${unknown}” in ${this.place}.`);
  }
}

/** The host of an https address, lowercase. A template may stand in the path ("https://x.example{detail}") but not in
 * the host. */
function hostOf(url: string, place: string): string {
  const authority = url.slice("https://".length);
  const end = authority.search(/[/?#{]/);
  const hostPart = end < 0 ? authority : authority.slice(0, end);
  const templated = end >= 0 && authority[end] === "{" && !/^\{[^}]*\}(?:[/?#]|$)/.test(authority.slice(end));
  const host = hostPart.slice(hostPart.lastIndexOf("@") + 1).replace(/:\d*$/, "").toLowerCase();
  if (!host || templated || host.includes("{") || host.includes("}")) throw new RecipeError(`The host of an address can't be a template (${place}).`);
  return host;
}

function requireHTTPS(url: string, place: string): void {
  if (!url.toLowerCase().startsWith("https://")) throw new RecipeError(`Addresses have to start with https:// (${place}).`);
  hostOf(url, place);
}

function readRecipe(r: Reader): SourceRecipe {
  const id = r.required("id");
  const place = `source “${id}”`;
  const reader = new Reader(r.object, place);
  reader.value("id");
  const name = reader.required("name");
  const tag = reader.string("tag") ?? name;
  const typeName = reader.required("type");
  if (typeName !== "json" && typeName !== "html" && typeName !== "torznab") throw new RecipeError(`“type” of ${place} should be json, html or torznab.`);
  const type = typeName;
  let kinds = new Set<QueryKind>(QUERY_KINDS);
  const kindNames = reader.strings("kinds");
  if (kindNames) {
    kinds = new Set();
    for (const kind of kindNames) {
      if (!QUERY_KINDS.includes(kind as QueryKind)) throw new RecipeError(`“kinds” of ${place} can only have movie, episode, season and text.`);
      kinds.add(kind as QueryKind);
    }
  }
  const needsIMDb = reader.bool("needsIMDb") ?? false;

  const requests: RequestRecipe[] = [];
  const requestValue = reader.value("request");
  if (requestValue !== undefined) {
    const list = Array.isArray(requestValue) ? requestValue : [requestValue];
    list.forEach((element, index) => {
      const label = list.length > 1 ? `request ${index + 1} of ${place}` : `request of ${place}`;
      requests.push(readRequest(new Reader(element, label)));
    });
  }
  const pagesReader = reader.child("pages");
  let pages: SourceRecipe["pages"];
  if (pagesReader) {
    pages = { from: pagesReader.int("from") ?? 1, max: pagesReader.int("max") ?? 1 };
    const stopBelow = pagesReader.int("stopBelow");
    if (stopBelow !== undefined) pages.stopBelow = stopBelow;
    pagesReader.finish();
  }
  const results = reader.string("results");
  const rowsReader = reader.child("rows");
  let rows: SourceRecipe["rows"];
  if (rowsReader) {
    rows = { split: rowsReader.required("split") };
    rowsReader.finish();
  }

  const fields: Record<string, FieldRecipe> = {};
  const fieldsValue = reader.value("fields");
  if (fieldsValue !== undefined) {
    const object = new Reader(fieldsValue, `fields of ${place}`);
    for (const key of Object.keys(object.object).sort()) {
      if (!FIELD_NAMES.has(key)) throw new RecipeError(`Unknown field “${key}” in ${place}.`);
      fields[key] = readField(object.value(key), `field “${key}” of ${place}`);
    }
  }

  const exclude: ExcludeRule[] = [];
  const excludeValue = reader.value("exclude");
  if (excludeValue !== undefined) {
    if (!Array.isArray(excludeValue)) throw new RecipeError(`“exclude” of ${place} should be a list.`);
    for (const element of excludeValue) {
      const rule = new Reader(element, `exclude of ${place}`);
      const field = rule.required("field");
      const between = rule.ints("between");
      if (between) {
        if (between.length !== 2) throw new RecipeError(`“between” in exclude of ${place} needs two numbers.`);
        exclude.push({ field, between: [between[0], between[1]] });
      } else {
        const values = rule.strings("in");
        const equals = values ? undefined : rule.string("equals");
        if (values) exclude.push({ field, in: values });
        else if (equals !== undefined) exclude.push({ field, equals });
        else throw new RecipeError(`Each exclude in ${place} needs “equals”, “between” or “in”.`);
      }
      rule.finish();
    }
  }

  let match: MatchRule = { mode: "name" };
  const matchValue = reader.value("match");
  if (typeof matchValue === "string") {
    match = readMatch(matchValue, undefined, undefined, false, place);
  } else if (matchValue !== undefined) {
    const m = new Reader(matchValue, `match of ${place}`);
    match = readMatch(m.required("mode"), m.string("title"), m.string("year"), m.bool("unlessIMDb") ?? false, place);
    m.finish();
  }

  let parsed: SourceRecipe["parsed"];
  const parsedReader = reader.child("parsed");
  if (parsedReader) {
    let codec: NonNullable<SourceRecipe["parsed"]>["codec"];
    const c = parsedReader.child("codec");
    if (c) {
      const field = c.required("field");
      const map: Record<string, string> = {};
      for (const [k, v] of Object.entries(c.dictionary("map") ?? {})) map[k.toLowerCase()] = v;
      codec = { field, map };
      const fallback = c.string("default");
      if (fallback !== undefined) codec.fallback = fallback;
      c.finish();
    }
    parsed = {};
    const title = parsedReader.string("title");
    if (title !== undefined) parsed.title = title;
    if (codec) parsed.codec = codec;
    parsedReader.finish();
  }

  let fileList: SourceRecipe["fileList"];
  const f = reader.child("fileList");
  if (f) {
    fileList = { url: f.required("url"), name: f.required("name"), size: f.required("size") };
    const files = f.string("files");
    if (files !== undefined) fileList.files = files;
    requireHTTPS(fileList.url, f.place);
    f.finish();
  }

  let detail: SourceRecipe["detail"];
  const d = reader.child("detail");
  if (d) {
    let files: NonNullable<SourceRecipe["detail"]>["files"];
    const fr = d.child("files");
    if (fr) {
      files = { regex: fr.required("regex"), name: fr.int("name") ?? 1, size: fr.int("size") ?? 2 };
      fr.finish();
    }
    detail = {
      url: d.required("url"),
      limit: d.int("limit") ?? 8,
      parallel: Math.max(d.int("parallel") ?? 4, 1),
      timeout: d.double("timeout") ?? 5,
      infoHash: d.strings("infoHash") ?? [],
    };
    const mustStartWith = d.string("mustStartWith");
    if (mustStartWith !== undefined) detail.mustStartWith = mustStartWith;
    if (files) detail.files = files;
    requireHTTPS(detail.url, d.place);
    d.finish();
  }

  let torznab: SourceRecipe["torznab"];
  const t = reader.child("torznab");
  if (t) {
    const categories = t.child("categories");
    const movie = categories?.ints("movie") ?? [2000];
    const tv = categories?.ints("tv") ?? [5000];
    categories?.finish();
    torznab = { url: t.required("url"), categories: { movie, tv } };
    const apiKey = t.string("apiKey");
    if (apiKey !== undefined) torznab.apiKey = apiKey;
    requireHTTPS(torznab.url, t.place);
    t.finish();
  }
  reader.finish();

  if (type === "json" || type === "html") {
    if (requests.length === 0) throw new RecipeError(`${place} needs a “request”.`);
    if (type === "html" && !rows) throw new RecipeError(`${place} needs “rows”, where each result starts.`);
  } else if (!torznab) {
    throw new RecipeError(`${place} needs “torznab” with the server's url.`);
  }
  if (type !== "torznab" && !fields.name) throw new RecipeError(`${place} needs a “name” field.`);
  const regexes = [...Object.values(fields).flatMap((x) => (x.regex === undefined ? [] : [x.regex])), ...(detail?.infoHash ?? []), ...(detail?.files ? [detail.files.regex] : [])];
  for (const regex of regexes) {
    try {
      new RegExp(regex, "s");
    } catch {
      throw new RecipeError(`A regex in ${place} can't be read: ${regex}`);
    }
  }

  const recipe: SourceRecipe = { id, name, tag, type, kinds, needsIMDb, requests, fields, exclude, match, trackers: [] };
  if (pages) recipe.pages = pages;
  if (results !== undefined) recipe.results = results;
  if (rows) recipe.rows = rows;
  if (parsed) recipe.parsed = parsed;
  if (fileList) recipe.fileList = fileList;
  if (detail) recipe.detail = detail;
  if (torznab) recipe.torznab = torznab;
  return recipe;
}

function readMatch(mode: string, title: string | undefined, year: string | undefined, unlessIMDb: boolean, place: string): MatchRule {
  switch (mode) {
    case "name": return { mode: "name" };
    case "episodeFields": return { mode: "episodeFields" };
    case "none": return { mode: "none" };
    case "titleField": {
      if (title === undefined) throw new RecipeError(`match “titleField” in ${place} needs “title”.`);
      return year === undefined ? { mode, title, unlessIMDb } : { mode, title, year, unlessIMDb };
    }
    default: throw new RecipeError(`match in ${place} should be name, episodeFields, titleField or none.`);
  }
}

function readRequest(r: Reader): RequestRecipe {
  const method = (r.string("method") ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") throw new RecipeError(`“method” in ${r.place} should be GET or POST.`);
  const url = r.required("url");
  requireHTTPS(url, r.place);
  const request: RequestRecipe = { method, url, query: r.dictionary("query") ?? {}, headers: {}, redirects: true };
  const body = r.value("body");
  if (body !== undefined) request.body = body;
  request.headers = r.dictionary("headers") ?? {};
  const timeout = r.double("timeout");
  if (timeout !== undefined) request.timeout = timeout;
  request.redirects = r.bool("redirects") ?? true;
  const when = r.child("when");
  if (when) {
    const hasIMDb = when.bool("hasIMDb");
    if (hasIMDb !== undefined) request.hasIMDb = hasIMDb;
    when.finish();
  }
  r.finish();
  return request;
}

function readField(value: unknown, place: string): FieldRecipe {
  const field: FieldRecipe = { paths: [], group: 1, text: false, firstWithText: false, sizeText: false };
  if (typeof value === "string") return { ...field, paths: [value] };
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) return { ...field, paths: value as string[] };
  const r = new Reader(value, place);
  field.paths = r.strings("path") ?? [];
  const template = r.string("template");
  if (template !== undefined) field.template = template;
  const regex = r.string("regex");
  if (regex !== undefined) field.regex = regex;
  field.group = r.int("group") ?? 1;
  const textGroup = r.int("textGroup");
  if (textGroup !== undefined) field.textGroup = textGroup;
  const unitGroup = r.int("unitGroup");
  if (unitGroup !== undefined) field.unitGroup = unitGroup;
  field.text = r.bool("text") ?? false;
  field.firstWithText = r.bool("firstWithText") ?? false;
  const after = r.string("after");
  if (after !== undefined) field.after = after;
  field.sizeText = r.bool("sizeText") ?? false;
  r.finish();
  if (field.paths.length === 0 && field.template === undefined && field.regex === undefined) throw new RecipeError(`${place} needs a “path”, “template” or “regex”.`);
  return field;
}
