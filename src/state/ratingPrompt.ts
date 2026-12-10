/** The pending "How was it?": set when a player closes (decided a tick later, so StrictMode's test unmount is
 * undone by the remount), held across Next Episode, shown by RatingHost outside the player. */
import { useSyncExternalStore } from "react";
import { HOLD_MAX_MS, heldFor, onClose, type Held, type RatingTitle } from "../lib/player/ratingAsk";
import { ratingFor, subscribeRatings } from "../lib/ratings";

export interface RatingPrompt { title: RatingTitle; editing: boolean; approved: boolean }
let prompt: RatingPrompt | undefined;
let held: Held<RatingTitle> | undefined;
const closes = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
const set = (next: RatingPrompt | undefined) => { prompt = next; for (const l of listeners) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function cancelPlayerClose(fileID: number): void {
  const timer = closes.get(fileID);
  if (timer !== undefined) clearTimeout(timer);
  closes.delete(fileID);
}

export function playerClosed(fileID: number, p: { finished?: RatingTitle; show?: number; nextStarting: boolean; now?: number; openedAt?: number }): void {
  cancelPlayerClose(fileID);
  closes.set(fileID, setTimeout(() => {
    closes.delete(fileID);
    const now = p.now ?? Date.now();
    // The hold is measured when this player opened (native RatingHold.take). A player with no show (its entry never
    // came) releases the held title: it is asked about then, not lost.
    const kept = p.show === undefined ? (held && (p.openedAt ?? now) - held.at < HOLD_MAX_MS ? held.title : undefined) : heldFor(held, p.show, p.openedAt ?? now);
    held = undefined;
    const { ask, hold } = onClose(p.finished, kept, p.nextStarting);
    if (hold) held = { title: hold, show: p.show, at: now };
    if (ask) set({ title: ask, editing: false, approved: false });
  }, 0));
}

export const openRatingEditor = (title: RatingTitle) => set({ title, editing: true, approved: true });
export const approveRating = () => { if (prompt) set({ ...prompt, approved: true }); };
export const dismissRating = () => set(undefined);
export const dropHeldRating = () => { held = undefined; };
export const currentRatingPrompt = () => prompt;
export const useRatingPrompt = () => useSyncExternalStore(subscribe, () => prompt);
export const useYourRating = (key: string | undefined) => useSyncExternalStore(subscribeRatings, () => (key ? ratingFor(key) : undefined));
