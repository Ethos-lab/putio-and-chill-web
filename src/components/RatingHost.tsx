import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { useLocation } from "react-router-dom";
import type { RatingCardProps } from "./RatingCard";
import { shouldAskToRate } from "../lib/player/ratingAsk";
import { markAsked, ratingEntry, wasAsked } from "../lib/ratings";
import { useSettings } from "../lib/settings";
import { useProfiles } from "../state/profiles";
import { approveRating, dismissRating, dropHeldRating, useRatingPrompt } from "../state/ratingPrompt";

const RatingCard = lazy((): Promise<{ default: ComponentType<RatingCardProps> }> => import("./RatingCard").then((m) => ({ default: m.RatingCard })).catch(() => ({ default: () => null })));

/** Shows "How was it?" once the player's route has been left. */
export function RatingHost() {
  const prompt = useRatingPrompt();
  const { pathname } = useLocation();
  const settings = useSettings();
  const { active, needsPicker } = useProfiles();
  const profileID = active?.id ?? "";
  const inPlayer = pathname.startsWith("/play/");
  // Another profile: nothing held or asked carries over.
  useEffect(() => () => { dropHeldRating(); dismissRating(); }, [profileID]);
  useEffect(() => {
    // Waits while Who's watching? shows (native RatingAsk.canShowNow).
    if (!prompt || prompt.approved || inPlayer || needsPicker) return;
    const { key } = prompt.title;
    if (shouldAskToRate({
      askForRating: settings.askForRating, hasEntry: ratingEntry(key) !== undefined,
      asked: wasAsked(profileID, key), sameProfile: prompt.title.profileID === profileID,
    })) {
      markAsked(profileID, key);
      approveRating();
    } else dismissRating();
  }, [prompt, inPlayer, needsPicker, settings.askForRating, profileID]);
  if (!prompt?.approved || inPlayer || needsPicker) return null;
  return <Suspense fallback={null}><RatingCard title={prompt.title} editing={prompt.editing} onClose={dismissRating} /></Suspense>;
}
