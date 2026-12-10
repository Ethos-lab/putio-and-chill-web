/** Which MDBList charts and lists show where (native's MDBLists). Lists about rips never show: this follows the App
 * Store build, by the list's name and its summary. */
import { CHARTS, type MDBChart, type MDBList } from "../api/mdblist";
import type { MediaKind } from "../api/tmdb";

export const ROW_CHARTS: readonly MDBChart[] = ["justwatch-streaming-charts", "trending", "anticipated"];
export const PAGE_CHARTS: readonly MDBChart[] = ["most-watched-week", "popular", "moviemeter", "most-watched", "streaming-charts"];

// Native's pattern; it names what such lists are about, to keep them out (code only, never shown).
const RIPS = /\b(remux|rips?|torrents?|web-?dl|blu-?ray|bdrip|p7|fel|dolby vision|4k releases?)\b/i;
export const isAboutRips = (text?: string) => Boolean(text && RIPS.test(text));

export function listsFor(kind: MediaKind, lists: MDBList[]): MDBList[] {
  return lists.filter((l) => (!l.kind || l.kind === kind) && l.count > 0 && !isAboutRips(l.name) && !isAboutRips(l.summary));
}

export const ROW_SIZE = 20;
/** "See all" when a chart has more than a row's worth at a glance. */
export const SEE_ALL_OVER = 10;

export interface RankChangeView { text: string; label: string; tone: "up" | "down" }
export function rankChange(change?: number): RankChangeView | undefined {
  if (!change) return undefined;
  return change > 0 ? { text: `▲${change}`, label: `Up ${change}`, tone: "up" } : { text: `▼${-change}`, label: `Down ${-change}`, tone: "down" };
}

export function rowLists(kind: MediaKind, popular: MDBList[], curated: MDBList[]): MDBList[] {
  const seen = new Set<number>();
  return [...listsFor(kind, popular).slice(0, 10), ...listsFor(kind, curated).slice(0, 10)].filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)));
}

export function listDetail(l: Pick<MDBList, "owner" | "count">): string {
  const titles = `${l.count} title${l.count === 1 ? "" : "s"}`;
  return l.owner ? `by ${l.owner} · ${titles}` : titles;
}

export const isMDBChart = (value: string | undefined): value is MDBChart => CHARTS.includes(value as MDBChart);

export function listsPageSections(kind: MediaKind, popular: MDBList[], curated: MDBList[]): { title: "Popular Lists" | "Curated"; lists: MDBList[] }[] {
  return ([["Popular Lists", listsFor(kind, popular)], ["Curated", listsFor(kind, curated)]] as const)
    .filter(([, lists]) => lists.length > 0)
    .map(([title, lists]) => ({ title, lists }));
}

export function listHeadingDetail(list: Pick<MDBList, "owner" | "count"> | undefined, kids: { active: boolean; complete: boolean; shown: number }): string | undefined {
  if (!list) return undefined;
  if (!kids.active) return listDetail(list);
  // A Kids profile sees fewer than the list holds: its own count, once every page is in.
  if (kids.complete) return listDetail({ owner: list.owner, count: kids.shown });
  return list.owner ? `by ${list.owner}` : undefined;
}
