/** Reading web pages with a recipe's regexes (port of the native HTMLRow and TextTools): each result row's fields,
 * tags removed, entities decoded, "3.1 GB" in bytes. Regexes are JavaScript ones with the `s` flag, as native reads
 * them with `.dotMatchesLineSeparators`. */
import type { FieldRecipe, SourceRecipe } from "./sourcesFile";
import { renderTemplate } from "./template";

/** How a result's fields are read, whatever the answer's format. */
export interface RecipeFields {
  string(name: string): string | undefined;
  int(name: string): number | undefined;
  /** A path or field that isn't one of the named fields (JSON paths; in web pages, the same as `string`). */
  raw(path: string): string | undefined;
  /** The named field, else the path. */
  value(nameOrPath: string): string | undefined;
}

export function recipeFields(string: (name: string) => string | undefined, int: (name: string) => number | undefined, raw: (path: string) => string | undefined): RecipeFields {
  return { string, int, raw, value: (nameOrPath) => string(nameOrPath) ?? raw(nameOrPath) };
}

/** A whole number from a field's text: a size in words for `sizeText` fields, else digits (commas allowed). */
export function fieldNumber(field: FieldRecipe, text: string): number | undefined {
  if (field.sizeText) return textSize(text);
  const digits = text.replace(/,/g, "").trim();
  return isWholeNumber(digits) ? Number(digits) : undefined;
}

/** Digits with an optional sign, nothing else: "-12", "+3", "584". */
export function isWholeNumber(text: string): boolean {
  return /^[+-]?\d+$/.test(text);
}

const regexes = new Map<string, RegExp | null>();

function compiled(pattern: string): RegExp | undefined {
  if (!regexes.has(pattern)) {
    let regex: RegExp | null = null;
    try {
      regex = new RegExp(pattern, "gs");
    } catch {
      // A regex that can't be read finds nothing (the file check reports it).
    }
    regexes.set(pattern, regex);
  }
  return regexes.get(pattern) ?? undefined;
}

/** Every match's groups (index 0 is the whole match); a group that took no part is "". `.` crosses lines. */
export function captures(pattern: string, text: string): string[][] {
  const regex = compiled(pattern);
  if (!regex) return [];
  return [...text.matchAll(regex)].map((m) => Array.from(m, (group) => group ?? ""));
}

/** Tags removed, entities decoded, whitespace collapsed. */
export function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text
    .replace(/&#(\d+);/g, (whole, n: string) => fromCodePoint(Number(n)) ?? whole)
    .replace(/&#x([0-9a-f]+);/gi, (whole, n: string) => fromCodePoint(parseInt(n, 16)) ?? whole)
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const fromCodePoint = (n: number) => (n <= 0x10ffff ? String.fromCodePoint(n) : undefined);

/** "3.1" "GB" → bytes. Torrent sites count in 1024s. */
export function textBytes(number: string, unit: string): number | undefined {
  const value = Number(number.replace(/,/g, ""));
  if (number.trim() === "" || !Number.isFinite(value)) return undefined;
  const power: Record<string, number> = { K: 1, M: 2, G: 3, T: 4 };
  return Math.round(value * 1024 ** (power[unit.charAt(0).toUpperCase()] ?? 0));
}

/** A size written out ("3.1 GB", "584 bytes"), or undefined when the text isn't one. */
export function textSize(text: string): number | undefined {
  const parts = /^\s*([\d.,]+)\s*([KMGT]i?B|bytes?|B)\s*$/.exec(text);
  return parts ? textBytes(parts[1], parts[2]) : undefined;
}

/** One result row of a web page, its fields read with the recipe's regexes (each read once). */
export class HTMLRow {
  private matches = new Map<string, string[] | undefined>();

  constructor(readonly html: string, readonly recipe: SourceRecipe) {}

  get fields(): RecipeFields {
    const string = (name: string) => this.string(name);
    return recipeFields(string, (name) => this.int(name), string);
  }

  private rendering = new Set<string>();

  string(name: string): string | undefined {
    const field = this.recipe.fields[name];
    if (!field) return undefined;
    if (field.template !== undefined) {
      // A template that names itself (directly or through another) is missing rather than endless.
      if (this.rendering.has(name)) return undefined;
      this.rendering.add(name);
      try {
        return renderTemplate(field.template, (n) => this.string(n));
      } finally {
        this.rendering.delete(name);
      }
    }
    const match = this.match(name);
    if (!match || match.length <= field.group) return undefined;
    if (field.unitGroup !== undefined && match.length > field.unitGroup) {
      const bytes = textBytes(match[field.group], match[field.unitGroup]);
      return bytes === undefined ? undefined : String(bytes);
    }
    return field.text ? plainText(match[field.group]) : match[field.group];
  }

  int(name: string): number | undefined {
    const field = this.recipe.fields[name];
    const text = field && this.string(name);
    return field && text !== undefined ? fieldNumber(field, text) : undefined;
  }

  /** The field's regex match (all groups), searched after the `after` field's match when there is one. */
  private match(name: string): string[] | undefined {
    if (this.matches.has(name)) return this.matches.get(name);
    // Set first, so fields that name each other in `after` can't loop.
    this.matches.set(name, undefined);
    let found: string[] | undefined;
    const field = this.recipe.fields[name];
    if (field?.regex !== undefined) {
      let text = this.html;
      if (field.after !== undefined && field.after !== name) {
        const previous = this.match(field.after);
        const at = previous ? this.html.indexOf(previous[0]) : -1;
        if (previous && at >= 0) text = this.html.slice(at + previous[0].length);
      }
      const all = captures(field.regex, text);
      if (field.firstWithText) {
        const group = field.textGroup ?? field.group;
        found = all.find((m) => m.length > group && plainText(m[group]) !== "");
      } else {
        found = all[0];
      }
    }
    this.matches.set(name, found);
    return found;
  }
}
