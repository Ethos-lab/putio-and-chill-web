/** Which MDBList charts and lists show where (native's MDBLists). Lists about rips never show: this follows the App
 * Store build, by the list's name and its summary. */
import type { MDBChart, MDBList } from "../api/mdblist";
import type { MediaKind } from "../api/tmdb";

export const ROW_CHARTS: readonly MDBChart[] = ["justwatch-streaming-charts", "trending", "anticipated"];
export const PAGE_CHARTS: readonly MDBChart[] = ["most-watched-week", "popular", "moviemeter", "most-watched", "streaming-charts"];

// Native's pattern; it names what such lists are about, to keep them out (code only, never shown).
const RIPS = /\b(remux|rips?|torrents?|web-?dl|blu-?ray|bdrip|p7|fel|dolby vision|4k releases?)\b/i;
export const isAboutRips = (text?: string) => Boolean(text && RIPS.test(text));

export function listsFor(kind: MediaKind, lists: MDBList[]): MDBList[] {
  return lists.filter((l) => (!l.kind || l.kind === kind) && l.count > 0 && !isAboutRips(l.name) && !isAboutRips(l.summary));
}
