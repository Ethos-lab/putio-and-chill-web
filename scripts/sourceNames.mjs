// The search sites' names and hosts that must never ship (scripts/check-no-source-names.mjs).
export const SOURCE_NAMES = ["apibay", "eztv", "knaben", "torrentgalaxy", "torrents-csv", "tgxtablerow", "accel.li", "chill.institute"];

/** The hash in Vite's asset names (`index-DmeztVRW.js`), only the `-DmeztVRW` part: the 8-character content hash can
 * spell a name by chance and changes with every build. The name in front of it stays, so `knaben-provider.js` is found. */
const HASHED_ASSET = /-[A-Za-z0-9_-]{8}(?=\.(?:js|mjs|css|map|woff2?|ttf|png|jpe?g|svg|webp|avif|gif|ico|json|wasm)\b)/gu;

export function withoutHashedAssets(text) {
  return text.replace(HASHED_ASSET, "");
}

/** The names found in a shipped file's text (hashed asset names left out). */
export function sourceNamesIn(text) {
  const lower = withoutHashedAssets(text).toLowerCase();
  return SOURCE_NAMES.filter((word) => lower.includes(word));
}
