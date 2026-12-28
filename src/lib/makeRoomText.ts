/** What making room says about itself in Settings and in the question (the native apps' MakeRoomText). */
import { bytes } from "./format";
import type { MakeRoomMode } from "./settings";

export const trashNote = "They go to put.io's Trash, and are deleted from there too if that's what it takes to free the space.";

export const makeRoomChoices: { value: MakeRoomMode; label: string }[] = [
  { value: "ask", label: "Ask first" }, { value: "automatic", label: "Delete automatically" }, { value: "off", label: "Don't make room" },
];

/** Under the setting: what the picked choice does. */
export const makeRoomExplanation: Record<MakeRoomMode, string> = {
  ask: "Shows what would be deleted, the downloads you haven't watched for the longest first, and asks once. Nothing you're watching or saved to My List is ever offered.",
  automatic: "Deletes the downloads you haven't watched for the longest without asking, for good if put.io's Trash still counts them, and tells you what went. Nothing you're watching or saved to My List is ever deleted.",
  off: "Just says there isn't enough space.",
};

/** "Deleted Arrival and Heat to make room (6.5 GB)". */
export function madeRoomText(titles: string[], freed: number): string {
  const list = titles.length > 2 ? `${titles[0]} and ${titles.length - 1} more` : titles.join(" and ") || "a download";
  return `Deleted ${list} to make room (${bytes(freed)})`;
}
