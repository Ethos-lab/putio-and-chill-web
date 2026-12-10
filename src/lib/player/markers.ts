// markers.ts
/** What intro and credits detection read: chapters of the video, the intro range found, and a media server's
 * markers (part 5: Plex, Jellyfin; put.io has none). */
export interface ChapterMark { name: string; start: number; duration: number }
export interface IntroRange { start: number; end: number; source: "server" | "chapter" | "database" }
export interface MarkerSource {
  readonly canHaveMarkers: boolean;
  introRange(itemID: string): Promise<{ start: number; end: number } | undefined>;
  creditsStart(itemID: string): Promise<number | undefined>;
}

/** Both of one item's markers, from one server request (Plex metadata, Jellyfin segments). */
export interface ServerMarkers { intro?: { start: number; end: number }; creditsStart?: number }

/** A MarkerSource that asks `load` once per item for both answers; keeps the last `keep` items; a failed ask is
 * forgotten (asked again next time). */
export function sharedMarkers(load: (itemID: string) => Promise<ServerMarkers>, keep = 20): MarkerSource {
  const asked = new Map<string, Promise<ServerMarkers>>();
  const markersOf = (itemID: string): Promise<ServerMarkers> => {
    let answer = asked.get(itemID);
    if (!answer) {
      answer = load(itemID).catch(() => { asked.delete(itemID); return {}; });
      asked.set(itemID, answer);
      while (asked.size > keep) asked.delete(asked.keys().next().value!);
    }
    return answer;
  };
  return {
    canHaveMarkers: true,
    introRange: async (itemID) => (await markersOf(itemID)).intro,
    creditsStart: async (itemID) => (await markersOf(itemID)).creditsStart,
  };
}
