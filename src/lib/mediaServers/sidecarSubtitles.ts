/** Sidecar subtitle files next to a video ("Movie.en.forced.srt"), as native's SidecarSubtitles. */
const EXTENSIONS = new Set(["srt", "vtt"]);
const NOT_LANGUAGES = new Set(["und", "zxx", "mul", "ext"]);
export interface SidecarTags { language?: string; forced: boolean; sdh: boolean }

const stemOf = (name: string) => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(0, i) : name; };
export const isSubtitleName = (name: string) => !name.startsWith(".") && EXTENSIONS.has(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) && name.lastIndexOf(".") > 0;

let names: Map<string, string> | undefined;
const display = () => new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
function englishNames(): Map<string, string> {
  if (names) return names;
  const found = new Map([["farsi", "fa"]]);
  const d = display();
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (const a of letters) for (const b of letters) {
    const name = d.of(a + b)?.toLowerCase();
    if (name && /^\p{L}+$/u.test(name) && !found.has(name)) found.set(name, a + b);
  }
  names = found;
  return found;
}
function languageCode(tag: string): string | undefined {
  const parts = tag.split(/[-_]/);
  const first = parts[0]!;
  if (/^[A-Za-z]{2,3}$/.test(first) && parts.length <= 2) {
    try { if (display().of(first.toLowerCase())) return tag; } catch { /* not a language tag */ }
  }
  if (tag.length > 3 && /^\p{L}+$/u.test(tag)) return englishNames().get(tag.toLowerCase());
  return undefined;
}

export function sidecarTags(subtitle: string, video: string): SidecarTags | undefined {
  if (!isSubtitleName(subtitle)) return undefined;
  const base = stemOf(video);
  const stem = stemOf(subtitle);
  if (!base || stem.length < base.length || stem.slice(0, base.length).toLowerCase() !== base.toLowerCase()) return undefined;
  const rest = stem.slice(base.length);
  if (!rest) return { forced: false, sdh: false };
  if (!rest.startsWith(".")) return undefined;
  let language: string | undefined;
  let forced = false, sdh = false;
  for (const tag of rest.slice(1).split(".")) {
    const t = tag.toLowerCase();
    if (t === "forced" || t === "foreign") forced = true;
    else if (t === "sdh" || t === "cc") sdh = true;
    else if (t === "default" || NOT_LANGUAGES.has(t)) continue;
    else if (t === "hi" && language !== undefined) sdh = true;
    else {
      const code = language === undefined ? languageCode(tag) : undefined;
      if (code === undefined) return undefined;
      language = code;
    }
  }
  return language === undefined ? { forced, sdh } : { language, forced, sdh };
}
export const sidecarsOf = (video: string, names: string[]) => names.filter((n) => sidecarTags(n, video) !== undefined);

/** The legacy encodings subtitle files are still found in, in native's order (Windows Arabic/Persian, Cyrillic,
 * Western): the first of the likeliest wins. */
const LEGACY = ["windows-1256", "windows-1251", "windows-1252"] as const;

const scriptOf = (c: string) =>
  c < "\x80" || /\p{Script=Latin}/u.test(c) ? "latin"
    : /\p{Script=Cyrillic}/u.test(c) ? "cyrillic"
      : /\p{Script_Extensions=Arabic}/u.test(c) ? "arabic" : "other";

/** How much a decoding reads like text. Each word with letters beyond ASCII counts for its length when its letters
 * are of one script, cased like a word, and (for Latin) not mostly accented letters; else against. Mis-decoded text
 * mixes scripts ("seًor", "Cafй"), mixes case ("ÑëÀì"), or turns a whole word into accented Latin ("Ïðèâåò"). C1
 * controls count against. */
function plausibility(text: string): number {
  let score = 0;
  for (const word of text.match(/[\p{L}\p{M}]+/gu) ?? []) {
    if (/^[\x00-\x7f]+$/.test(word)) continue;
    const letters = [...word];
    const scripts = new Set(letters.map(scriptOf));
    const accented = letters.filter((c) => c >= "\x80" && scriptOf(c) === "latin").length;
    const mixedCase = /\p{Ll}\p{Lu}/u.test(word);
    const odd = scripts.size > 1 || scripts.has("other") || mixedCase || (scripts.has("latin") && letters.length >= 2 && accented * 2 > letters.length);
    score += odd ? -letters.length : letters.length;
  }
  return score - 2 * (text.match(/[\u0080-\u009f]/g)?.length ?? 0);
}

/** windows-1252's 0x80–0x9F (the rest is Latin-1), as WHATWG maps them. Decoded by hand: Node's TextDecoder reads
 * "windows-1252" as Latin-1. */
const CP1252_C1 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ";
function decode1252(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += b >= 0x80 && b < 0xa0 ? CP1252_C1[b - 0x80] : String.fromCharCode(b);
  return text;
}

/** A subtitle file's bytes as text, as native's SubtitleText.decode: UTF-8 when they are (a BOM dropped); otherwise
 * the likeliest of windows-1256, -1251 and -1252; Latin-1 as the last resort (it reads any bytes). */
export function decodeSubtitleBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch { /* not UTF-8 */ }
  let best: { text: string; score: number } | undefined;
  for (const encoding of LEGACY) {
    let text: string;
    try { text = encoding === "windows-1252" ? decode1252(bytes) : new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { continue; }
    const score = plausibility(text);
    if (!best || score > best.score) best = { text, score };
  }
  if (best) return best.text;
  let latin1 = "";
  for (const b of bytes) latin1 += String.fromCharCode(b);
  return latin1;
}
