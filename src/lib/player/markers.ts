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
