import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { tmdb } from "../api/tmdb";
import { Dialog } from "./files/Dialog";
import { validIMDbID, type RatingTitle } from "../lib/player/ratingAsk";
import { rate, ratingFor } from "../lib/ratings";
import { useKids } from "../state/kids";

/** "How was it?": ten choices, Save, Rate on IMDb (a plain link; it saves first), Not now. Editing from a title page:
 * Cancel and Remove rating, no footer. Never signs in to IMDb and never writes to it. */
export type RatingCardProps = { title: RatingTitle; editing: boolean; onClose: () => void };
export function RatingCard({ title, editing, onClose }: RatingCardProps) {
  const current = ratingFor(title.key);
  const [choice, setChoice] = useState<number | undefined>(editing ? current : undefined);
  // Kids profiles are asked, but get no link out.
  const kids = useKids().active;
  const queryClient = useQueryClient();
  const imdb = useQuery({
    queryKey: ["rating-imdb", title.kind, title.tmdbID, title.season, title.episode],
    queryFn: async () => (title.kind === "tv" && title.season !== undefined && title.episode !== undefined
      ? await tmdb.episodeIMDbID(title.tmdbID, title.season, title.episode).catch(() => undefined) : undefined)
      ?? (await queryClient.fetchQuery({ queryKey: ["detail", title.kind, title.tmdbID], queryFn: () => tmdb.detail(title.kind, title.tmdbID), staleTime: 60 * 60_000 })).imdbID ?? null,
    enabled: !kids,
    staleTime: 24 * 60 * 60_000,
  });
  const imdbID = validIMDbID(imdb.data ?? undefined) ? imdb.data : undefined;
  // Saving asks the profile to save soon (lib/ratings.ts).
  const save = (value: number | null) => { rate(title.key, value); };
  return (
    <Dialog title="How was it?" onClose={onClose}>
      <div className="stack-small">
        <p className="muted">{title.titleLine}</p>
        <div className="rating-choices" role="group" aria-label="Rating">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" className="rating-choice" aria-pressed={choice === n} aria-label={`Rate ${n} out of 10`}
              data-autofocus={n === (editing && current !== undefined ? current : 1) || undefined} onClick={() => setChoice(n)}>★ {n}</button>
          ))}
        </div>
        <div className="actions">
          {editing && current !== undefined && <button type="button" className="pill pill-danger" onClick={() => { save(null); onClose(); }}>Remove rating</button>}
          {imdbID && !kids && (
            <a className="pill" href={`https://www.imdb.com/title/${imdbID}/`} target="_blank" rel="noopener noreferrer"
              onClick={() => { if (choice !== undefined) { save(choice); onClose(); } }}>Rate on IMDb</a>
          )}
          <button type="button" className="pill" onClick={onClose}>{editing ? "Cancel" : "Not now"}</button>
          <button type="button" className="pill pill-primary" disabled={choice === undefined} onClick={() => { if (choice !== undefined) save(choice); onClose(); }}>Save</button>
        </div>
        {!editing && <p className="muted small">You can turn this off in Settings.</p>}
      </div>
    </Dialog>
  );
}
