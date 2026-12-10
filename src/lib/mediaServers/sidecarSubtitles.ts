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
