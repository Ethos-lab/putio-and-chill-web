/** Text helpers for list pages, with no imports, so scripts/check-latest-lists.mjs can bundle the MyMoviz parser on its own. */

/** "Unit 23 Reloaded 2024" → ["Unit 23 Reloaded", 2024]. */
export function splitYear(label: string): [string, number | undefined] {
  const m = /\s((?:19|20)\d{2})$/.exec(label);
  return m ? [label.slice(0, m.index), Number(m[1])] : [label, undefined];
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
