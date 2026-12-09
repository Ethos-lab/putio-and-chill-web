import { StrictMode, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { seasonQuestionText, type SeasonOffer } from "../lib/smartGet";
import { CloseIcon } from "./Icons";
import "../styles/versions.css";

/** What the user chose. */
export type SeasonAnswer = "season" | "episode" | "choose" | "cancel";

/** Smart Get found the episode missing or weak and its season's pack better: asks before sending anything. Download
 * Season N sends the pack for the episode; Download Episode Anyway (only when there's a weak one) sends the episode;
 * Choose Version opens Versions. It never switches to the season by itself. */
export function SeasonQuestion({ offer, showTitle, onSeason, onEpisode, onChoose, onCancel }: {
  offer: SeasonOffer; showTitle: string; onSeason(): void; onEpisode(): void; onChoose(): void; onCancel(): void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onCancel}>
      <div className="dialog dialog-small" role="alertdialog" aria-modal="true" aria-labelledby="season-question-title" aria-describedby="season-question-text" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <div className="eyebrow">{showTitle.toUpperCase()} · S{offer.season} E{offer.episodeNumber}</div>
            <h2 id="season-question-title">Download the whole season?</h2>
          </div>
          <button type="button" className="icon-button" aria-label="Cancel" onClick={onCancel}><CloseIcon /></button>
        </div>
        <p id="season-question-text">{seasonQuestionText(offer)}</p>
        <div className="season-question-actions">
          <button ref={first} type="button" className="pill pill-primary" onClick={onSeason}>Download Season {offer.season}</button>
          {offer.episode && <button type="button" className="pill" onClick={onEpisode}>Download Episode Anyway</button>}
          <button type="button" className="pill" onClick={onChoose}>Choose Version</button>
          <button type="button" className="pill" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** Shows the season question over the page and resolves with the answer. */
export function askSeasonQuestion(offer: SeasonOffer, showTitle: string): Promise<SeasonAnswer> {
  return new Promise((resolve) => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const root = createRoot(element);
    const answer = (result: SeasonAnswer) => () => { root.unmount(); element.remove(); resolve(result); };
    root.render(
      <StrictMode>
        <SeasonQuestion offer={offer} showTitle={showTitle} onSeason={answer("season")} onEpisode={answer("episode")} onChoose={answer("choose")} onCancel={answer("cancel")} />
      </StrictMode>,
    );
  });
}
