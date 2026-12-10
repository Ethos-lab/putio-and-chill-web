import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type TouchEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { discoverPage } from "../api/surprise";
import { image, tmdb, type CatalogItem, type MediaKind } from "../api/tmdb";
import { playPath, titlePath } from "../components/Cards";
import { CheckIcon, DiceIcon, EyeIcon, HistoryIcon, InfoIcon, PlayIcon, PlusIcon } from "../components/Icons";
import { TopBar } from "../components/TopBar";
import { runtime } from "../lib/format";
import { choose, initialSurprise, itemKey, moodByID, moods, afterRefilter, blastNote, roll, rollBlast, seenItKey, surpriseText, type SurpriseMode, type SurpriseState } from "../lib/surprise";
import { isPutioEntry, library } from "../lib/library";
import { BLAST_WAIT_MS, FIRST_ROLL_WAIT_MS, readWatched, useWatched } from "../lib/watchHistory/useWatched";
import { problemText, watchHistory } from "../lib/watchHistory/store";
import { certifications } from "../lib/kids/certifications";
import { itemRef } from "../lib/kids/kidsAccess";
import { useLibrary, useMyList } from "../state/hooks";
import { useKids } from "../state/kids";
import "../styles/surprise.css";

const day = 24 * 60 * 60_000;
// Read the store directly, so the roll callback doesn't depend on React state.
const watchHistoryLoading = () => watchHistory.loading;
const waitForHistory = (ms: number) => watchHistory.whenLoaded(ms);

/** "Can't decide?": a big random pick for a mood. Shuffle with the dice, the Space key or a swipe left;
 * "Not feeling it?" offers other matches for the same mood. Like the iPhone's SurprisePage. */
export function Surprise({ mode = "surprise" }: { mode?: SurpriseMode }) {
  const blast = mode === "blast";
  // Kind and mood live in the URL, so Back from a title returns to the same mood.
  const [params, setParams] = useSearchParams();
  const kind: MediaKind = params.get("kind") === "tv" ? "tv" : "movie";
  const mood = moodByID(params.get("mood"));
  const queryClient = useQueryClient();
  const [state, setState] = useState<SurpriseState>(initialSurprise);
  const [status, setStatus] = useState<"rolling" | "ready">("rolling");
  const [shuffles, setShuffles] = useState(0);
  const latest = useRef(state);
  latest.current = state;
  const ticket = useRef(0);
  // A Kids profile: picks only from titles rated for the child's age, once their ratings are in.
  const kids = useKids();
  const kidsNow = useRef(kids);
  kidsNow.current = kids;
  const history = useWatched();

  const admit = useCallback(async (items: CatalogItem[]) => {
    if (!kidsNow.current.active) return items;
    await certifications.ensure(items.map(itemRef));
    return kidsNow.current.visibleItems(items);
  }, []);

  const shuffle = useCallback(async () => {
    // The newest roll wins when moods change faster than TMDB answers.
    const mine = ++ticket.current;
    setStatus("rolling");
    setShuffles((n) => n + 1);
    try {
      let next: SurpriseState;
      if (blast) {
        next = await rollBlast(latest.current, readWatched().watched, mood, kind, Date.now(), undefined, admit);
        // Nothing known yet while the history is being read: wait for it (up to 2 min), then roll again (native).
        if (next.knowsNothing && watchHistoryLoading()) {
          await waitForHistory(BLAST_WAIT_MS);
          if (mine !== ticket.current) return;
          next = await rollBlast(latest.current, readWatched().watched, mood, kind, Date.now(), undefined, admit);
        }
      } else {
        // Don't offer what was seen: a history read that's running gets up to 3 s (native).
        if (watchHistoryLoading()) await waitForHistory(FIRST_ROLL_WAIT_MS);
        if (mine !== ticket.current) return;
        next = await roll(latest.current, (page) => queryClient.fetchQuery({
          queryKey: ["surprise", kind, mood.id, page], queryFn: () => discoverPage(kind, mood, page), staleTime: day,
        }), undefined, admit, readWatched().seen);
      }
      if (mine !== ticket.current) return;
      setState(next);
      setStatus("ready");
    } catch {
      // Page 1 failed to load: native shows the empty state rather than a stuck spinner.
      if (mine === ticket.current) { setState({ ...initialSurprise, empty: true }); setStatus("ready"); }
    }
  }, [kind, mood, queryClient, admit, blast]);

  // Rolls on arrival and whenever the kind or mood changes.
  useEffect(() => { void shuffle(); }, [shuffle]);

  // The profile went into Kids (or to another child) while open, or a rating changed: a pick or an alternative not
  // allowed now is rolled again (native `recheck`). Until then it isn't shown.
  const shownPick = state.pick && kids.access(itemRef(state.pick)) === "allowed" ? state.pick : undefined;
  const alternatives = kids.visibleItems(state.alternatives);
  const stale = Boolean(state.pick && !shownPick) || alternatives.length !== state.alternatives.length;
  useEffect(() => { if (stale && status === "ready") void shuffle(); }, [stale, status, shuffle]);

  // Seen it, the IMDb history arriving, a new rating: what's seen goes (native `refilter`). Never on Blast.
  useEffect(() => {
    if (blast || status !== "ready") return;
    const next = afterRefilter(latest.current, history.seen);
    if (next === "reroll") void shuffle();
    else if (next !== latest.current) setState(next);
  }, [history.seen, status, shuffle, blast]);

  const seenIt = (item: CatalogItem) => library.markTitleSeen(seenItKey(item), Date.now());

  // Space shuffles, unless it's typing or pressing a focused button or link.
  const shuffleRef = useRef(shuffle);
  shuffleRef.current = shuffle;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== " " || event.repeat || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, button, a, summary, [contenteditable], [role='button'], [role='textbox']")) return;
      event.preventDefault();
      void shuffleRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const set = (key: "kind" | "mood", value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => { swipeStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };
  const onTouchEnd = (e: TouchEvent) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x, dy = e.changedTouches[0].clientY - start.y;
    if (dx < -80 && Math.abs(dy) < 120) void shuffle();
  };

  const pick = shownPick;
  const rolling = status === "rolling";
  const text = surpriseText(mode, state);
  const note = blast && pick ? blastNote(history.watched.find((w) => itemKey(w.title) === itemKey(pick))) : undefined;

  return (
    <div className="page surprise-page">
      <section className={rolling ? "surprise-stage surprise-rolling" : "surprise-stage"} aria-label={blast ? "Blast from the past" : "Surprise me"}>
        {pick && <Backdrop key={itemKey(pick)} item={pick} />}
        <div className="surprise-scrim" />
        <TopBar back />

        <div className="surprise-controls">
          <div className="surprise-controls-row">
            <div className="eyebrow surprise-label">{text.eyebrow}</div>
            <div className="segmented surprise-kind" role="group" aria-label="Movies or series">
              {(["movie", "tv"] as const).map((k) => (
                <button key={k} type="button" className={kind === k ? "segment segment-on" : "segment"} aria-pressed={kind === k} onClick={() => set("kind", k)}>
                  {k === "movie" ? "Movies" : "Series"}
                </button>
              ))}
            </div>
          </div>
          <div className="mood-chips" role="group" aria-label="Mood">
            {moods.map((m) => (
              <button key={m.id} type="button" className="mood-chip" aria-pressed={m.id === mood.id} onClick={() => set("mood", m.id)}>
                <span aria-hidden="true">{m.emoji}</span>{m.title}
              </button>
            ))}
          </div>
          {!blast && history.problem && <p className="surprise-history-note">{problemText[history.problem]}</p>}
        </div>

        <div className="surprise-spacer" />

        <div className="surprise-pick" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          {state.empty && !rolling ? (
            <div className="surprise-message">
              <h1 className="surprise-message-title">{text.emptyTitle}</h1>
              <p className="muted">{text.emptyDetail}</p>
            </div>
          ) : pick ? (
            <Pick item={pick} moodLabel={`${mood.emoji} ${mood.title.toUpperCase()}`} onSeen={() => seenIt(pick)} blast={blast} label={text.label} watch={text.watch} note={note} />
          ) : (
            <p className="muted surprise-loading">Picking something…</p>
          )}
        </div>

        {alternatives.length > 0 && (
          <section className="surprise-alts" aria-labelledby="alts-heading">
            <h2 id="alts-heading" className="surprise-alts-title">Not feeling it?</h2>
            <div className="surprise-alts-row">
              {alternatives.map((alt) => (
                <div key={itemKey(alt)} className="alt-card-wrap">
                  <button type="button" className="alt-card" onClick={() => setState((s) => choose(s, alt))}>
                    <img src={image(alt.backdropPath, "w500")} alt="" loading="lazy" />
                    <span className="alt-title">{alt.title}</span>
                  </button>
                  {!blast && (
                    <button type="button" className="alt-seen" aria-label={`Seen it: ${alt.title}`} onClick={() => seenIt(alt)}>
                      <EyeIcon size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
        <button type="button" className="surprise-dice surprise-dice-corner" aria-label="Shuffle" aria-busy={rolling} aria-keyshortcuts="Space" onClick={() => void shuffle()}>
          <span className="surprise-dice-face" style={{ transform: `rotate(${shuffles * 360}deg)` }}><DiceIcon size={26} /></span>
          <span className="surprise-dice-label" aria-hidden="true">Shuffle</span>
        </button>
        <p className="visually-hidden" aria-live="polite">{pick && !rolling ? `${blast ? "From your past" : "Tonight's pick"}: ${pick.title}` : ""}</p>
      </section>
    </div>
  );
}

/** The wide still; upright phones get the poster, which fills the screen better. */
function Backdrop({ item }: { item: CatalogItem }) {
  const wide = image(item.backdropPath ?? item.posterPath, "w1280");
  const tall = item.posterPath ? image(item.posterPath, "w780") : undefined;
  if (!wide) return null;
  return (
    <picture className="surprise-backdrop">
      {tall && <source media="(max-width: 600px) and (orientation: portrait)" srcSet={tall} />}
      <img src={wide} alt="" />
    </picture>
  );
}

function Pick({ item, moodLabel, onSeen, blast, label, watch, note }: { item: CatalogItem; moodLabel: string; onSeen: () => void; blast: boolean; label: string; watch: string; note?: string }) {
  const lib = useLibrary();
  const myList = useMyList();
  // Same cache as the title page, so opening it after is instant.
  const detail = useQuery({ queryKey: ["detail", item.kind, item.tmdbID], queryFn: () => tmdb.detail(item.kind, item.tmdbID), staleTime: 60 * 60_000 });
  // Watch This plays when it's in put.io (where it was left off, else the first file), as Home's hero does.
  const files = lib.matching(item.tmdbID).filter((e) => e.match?.kind === item.kind);
  const started = lib.continueWatching().find((e) => e.match?.tmdbID === item.tmdbID && e.match.kind === item.kind);
  const first = [...files].sort((a, b) => ((a.match?.season ?? 0) - (b.match?.season ?? 0)) || ((a.match?.episode ?? 0) - (b.match?.episode ?? 0)))[0];
  const playable = started ?? first;
  const saved = myList.has(item);
  const genres = detail.data?.genres.slice(0, 4) ?? [];
  const overview = detail.data?.item.overview || item.overview;
  const length = runtime(detail.data?.runtimeMinutes);
  const seasons = detail.data?.numberOfSeasons;

  return (
    <div className="surprise-pick-layout">
      <div key={itemKey(item)} className="surprise-content">
        <div className="eyebrow">{label}{moodLabel}</div>
        <h1 className="surprise-title"><Link to={titlePath(item)} className="quiet-link">{item.title}</Link></h1>
        <div className="meta-row">
          {item.year && <span>{item.year}</span>}
          <span>{item.kind === "tv" ? "Series" : "Film"}</span>
          {length && <span>{length}</span>}
          {item.kind === "tv" && seasons ? <span>{seasons} season{seasons === 1 ? "" : "s"}</span> : null}
          {files.some(isPutioEntry) && <span className="in-putio"><CheckIcon size={15} />In put.io</span>}
          {item.rating ? <><span className="badge-tmdb">TMDB</span><span className="strong">{Math.round(item.rating * 10)}%</span></> : null}
        </div>
        {note && <div className="surprise-note"><HistoryIcon size={15} />{note}</div>}
        {genres.length > 0 && <div className="muted small">{genres.join(" · ")}</div>}
        {overview && <p className="surprise-overview">{overview}</p>}
        <div className="actions">
          <Link to={playable ? playPath(playable.id) : titlePath(item)} className="pill pill-primary"><PlayIcon size={16} />{watch}</Link>
          {playable && <Link to={titlePath(item)} className="pill"><InfoIcon />More Info</Link>}
          <button type="button" className="pill" aria-pressed={saved} onClick={() => myList.toggle(item)}>
            {saved ? <CheckIcon /> : <PlusIcon />}My List
          </button>
          {!blast && (
            <button type="button" className="pill" onClick={onSeen}><EyeIcon />Seen it</button>
          )}
        </div>
      </div>
    </div>
  );
}
