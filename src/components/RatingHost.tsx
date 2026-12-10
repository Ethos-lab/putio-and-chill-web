import { lazy, Suspense, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { shouldAskToRate } from "../lib/player/ratingAsk";
import { markAsked, ratingEntry, wasAsked } from "../lib/ratings";
import { useSettings } from "../lib/settings";
import { useProfiles } from "../state/profiles";
import { approveRating, dismissRating, dropHeldRating, useRatingPrompt } from "../state/ratingPrompt";

const RatingCard = lazy(() => import("./RatingCard").then((m) => ({ default: m.RatingCard })));

/** Shows "How was it?" once the player's route has been left. */
export function RatingHost() {
  const prompt = useRatingPrompt();
  const { pathname } = useLocation();
  const settings = useSettings();
  const profileID = useProfiles().active?.id ?? "";
  const inPlayer = pathname.startsWith("/play/");
  // Another profile: nothing held or asked carries over.
  useEffect(() => () => { dropHeldRating(); dismissRating(); }, [profileID]);
  useEffect(() => {
    if (!prompt || prompt.approved || inPlayer) return;
    const { key } = prompt.title;
    if (shouldAskToRate({
      askForRating: settings.askForRating, hasEntry: ratingEntry(key) !== undefined,
      asked: wasAsked(profileID, key), sameProfile: prompt.title.profileID === profileID,
    })) {
      markAsked(profileID, key);
      approveRating();
    } else dismissRating();
  }, [prompt, inPlayer, settings.askForRating, profileID]);
  if (!prompt?.approved || inPlayer) return null;
  return <Suspense fallback={null}><RatingCard title={prompt.title} editing={prompt.editing} onClose={dismissRating} /></Suspense>;
}
