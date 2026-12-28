import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { PutioTransfer } from "../api/putio";
import { image, tmdb, type Episode, type MediaKind, type TitleDetail } from "../api/tmdb";
import { playPath, WatchedBar, WatchedChip } from "../components/Cards";
import { AgeBadge } from "../components/AgeBadge";
import { DownloadMark } from "../components/DownloadMark";
import { useGetAndWatch, VersionsDialog, type GetTarget } from "../components/GetAndWatch";
import { CheckIcon, CloudDown, InfoIcon, LayersIcon, MoreIcon, PlayIcon, PlusIcon, RefreshIcon, StarIcon, TrailerIcon } from "../components/Icons";
import { KidsChecking, NotAvailable } from "../components/NotAvailable";
import { TopBar } from "../components/TopBar";
import { left as leftLabel, runtime } from "../lib/format";
import { badReleases } from "../lib/badReleases";
import { isFakeTransfer } from "../lib/fakeDownloads";
import { isPutioEntry, type LibraryEntry } from "../lib/library";
import { useIMDbRating } from "../lib/imdbRatings";
import { ratingLine } from "../lib/ratingLine";
import { titleLine } from "../lib/player/ratingAsk";
import { titleKey } from "../lib/profiles/titleMarks";
import { canRetry } from "../lib/retryDownloads";
import { settledPacks } from "../lib/seasonPack";
import { putioEpisodes } from "../lib/putioMarks";
import { airedEpisodes, episodeMark, markFor, seasonMark, seasonTransfer, statusText, transferFor, wholeSeasonInPutio, type MarkState } from "../lib/transfers";
import { useContinueWatching } from "../state/continueWatching";
import { useLibrary, useMyList } from "../state/hooks";
import { useKids } from "../state/kids";
import { useProfiles } from "../state/profiles";
import { openRatingEditor, useYourRating } from "../state/ratingPrompt";
import { useRetryDownloads } from "../state/retryDownloads";
import { useTransfers } from "../state/transfers";
import { CatalogShelf } from "./Home";
// Cast & Crew links share the person page's styles.
import "../styles/person.css";

export function Title() {
  const { kind, id } = useParams<{ kind: MediaKind; id: string }>();
  const tmdbID = Number(id);
  const detail = useQuery({ queryKey: ["detail", kind, tmdbID], queryFn: () => tmdb.detail(kind!, tmdbID), staleTime: 60 * 60_000 });
  useEffect(() => { window.scrollTo(0, 0); }, [kind, tmdbID]);
  // A Kids profile opens the page only once the title's rating is known and fits the child's age; nothing of the
  // title shows before that (the details carry the rating, so it's known once they're in).
  const access = useKids().access(kind === "movie" || kind === "tv" ? { tmdbID, kind } : undefined);
  if (access === "hidden") return <NotAvailable />;
  if (access === "checking") return detail.isError ? <NotAvailable /> : <KidsChecking />;

  if (detail.isError) {
    return <div className="page"><TopBar back /><div className="page-body narrow"><p className="error-text">Couldn't load this title.</p></div></div>;
  }
  if (!detail.data) return <div className="page"><TopBar back /><div className="page-body narrow"><p className="muted">Loading…</p></div></div>;
  return <TitleView key={`${kind}-${tmdbID}`} detail={detail.data} />;
}

function TitleView({ detail }: { detail: TitleDetail }) {
  const { item } = detail;
  // A Kids profile: no Get, Versions, trailer or links out.
  const kids = useKids().active;
  const lib = useLibrary();
  const myList = useMyList();
  const get = useGetAndWatch();
  const [versions, setVersions] = useState<GetTarget | null>(null);
  const [trailer, setTrailer] = useState(false);
  const files = lib.matching(item.tmdbID).filter((e) => e.match?.kind === item.kind);
  const canGet = get.canGet;
  const profileID = useProfiles().active?.id ?? "";
  const movieKey = titleKey({ tmdbID: item.tmdbID, kind: "movie" });
  // Continue Watching's card for this title: an episode to resume, or (a finished one's) next episode.
  const card = useContinueWatching().find((c) => (c.kind === "resume" ? c.entry.match : c.show)?.tmdbID === item.tmdbID
    && (c.kind === "resume" ? c.entry.match?.kind : c.show.kind) === item.kind);
  const started = card?.kind === "resume" ? card.entry : undefined;
  const upNext = card?.kind === "upNext" ? card.next : undefined;
  // The first movie or episode, played from its copy watched last (else put.io's, else the first library's).
  const first = [...files].sort(byEpisode)[0];
  const firstFile = first && lib.bestCopyOf(first);
  const playable = started ?? upNext?.entry ?? firstFile;
  const remaining = playable ? lib.remainingSeconds(playable, (detail.runtimeMinutes ?? 0) * 60 || undefined) : undefined;
  const code = playable?.match?.season !== undefined ? `S${playable.match.season} E${playable.match.episode ?? ""}` : "";
  const playLabel = started ? ["Resume", code, remaining !== undefined ? leftLabel(remaining) : ""].filter(Boolean).join(" · ").replace("Resume · ", "Resume ")
    : upNext?.entry ? `Play ${code}` : "Play";
  const target: GetTarget = { item, imdbID: detail.imdbID };

  return (
    <div className="page">
      <section className="hero hero-title" aria-label={item.title}>
        {item.backdropPath && <img className="hero-image" src={image(item.backdropPath, "w1280")} alt="" />}
        <div className="hero-scrim" />
        <TopBar back overlay />
        <div className="hero-content">
          <h1 className="display">{item.title}</h1>
          <div className="meta-row">
            <AgeBadge rating={detail.ageRating} />
            {item.year && <span>{item.year}</span>}
            {runtime(detail.runtimeMinutes) && <span>{runtime(detail.runtimeMinutes)}</span>}
            {item.kind === "tv" && detail.numberOfSeasons ? <span>{detail.numberOfSeasons} season{detail.numberOfSeasons === 1 ? "" : "s"}</span> : null}
            {files.some(isPutioEntry) && <span className="in-putio"><CheckIcon size={15} />In put.io</span>}
            {item.rating ? <><span className="badge-tmdb">TMDB</span><span className="strong">{Math.round(item.rating * 10)}%</span></> : null}
            {detail.imdbID && !kids && <a className="badge-imdb" href={`https://www.imdb.com/title/${detail.imdbID}/`} target="_blank" rel="noreferrer">IMDb</a>}
            <YourRating titleKey={item.kind === "movie" ? movieKey : undefined} item={item} watched={files.some((f) => lib.isWatched(f.id)) || lib.hasWatchedMark({ tmdbID: item.tmdbID, kind: "movie" })}
              onRate={() => movieKey && openRatingEditor({ key: movieKey, titleLine: item.title, profileID, tmdbID: item.tmdbID, kind: "movie" })} />
          </div>
          {item.overview && <p className="hero-overview">{item.overview}</p>}
          {detail.genres.length > 0 && <div className="muted small">{detail.genres.join(" · ")}</div>}
          <div className="actions">
            {playable ? (
              <Link to={upNext?.entry ? `${playPath(playable.id)}?from=0` : playPath(playable.id)} className="pill pill-primary">
                <PlayIcon size={16} />{playLabel}
              </Link>
            ) : item.kind === "movie" && canGet ? (
              <button type="button" className="pill pill-primary" disabled={get.busy} onClick={() => get.getBest(target)}>
                <PlayIcon size={16} />{get.busy ? "Getting…" : "Get & Watch"}
              </button>
            ) : null}
            {item.kind === "movie" && canGet && <button type="button" className="pill" onClick={() => setVersions(target)}><LayersIcon />Versions</button>}
            <button type="button" className="pill" aria-pressed={myList.has(item)} onClick={() => myList.toggle(item)}>
              {myList.has(item) ? <CheckIcon /> : <PlusIcon />}My List
            </button>
            {detail.trailerKey && !kids && <button type="button" className="pill" onClick={() => setTrailer(true)}><TrailerIcon />Trailer</button>}
          </div>
          {item.kind === "movie" && canGet && !files.some(isPutioEntry) && <FailedDownload tmdbID={item.tmdbID} />}
        </div>
      </section>

      <div className="page-body">
        {item.kind === "tv" && <Episodes detail={detail} upNext={upNext} onVersions={setVersions} />}
        {detail.cast.length > 0 && (
          <section className="shelf">
            <div className="shelf-head"><h2>Cast &amp; Crew</h2></div>
            <div className="cast">
              {detail.cast.map((c) => (
                <Link key={`${c.id}-${c.role}`} to={`/person/${c.id}`} className="cast-member">
                  {c.profilePath ? <img src={image(c.profilePath, "w185")} alt="" loading="lazy" /> : <div className="cast-fallback" aria-hidden="true">{initials(c.name)}</div>}
                  <div className="small strong">{c.name}</div>
                  {c.role && <div className="small muted">{c.role}</div>}
                </Link>
              ))}
            </div>
          </section>
        )}
        <CatalogShelf title="More Like This" items={detail.recommendations} />
      </div>

      {versions && <VersionsDialog target={versions} onClose={() => setVersions(null)} />}
      {trailer && detail.trailerKey && !kids && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setTrailer(false)}>
          <div className="trailer" role="dialog" aria-modal="true" aria-label={`${item.title} trailer`}>
            <iframe src={`https://www.youtube-nocookie.com/embed/${detail.trailerKey}?autoplay=1`} title={`${item.title} trailer`} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
          </div>
        </div>
      )}
    </div>
  );
}

const byEpisode = (a: LibraryEntry, b: LibraryEntry) => ((a.match?.season ?? 0) - (b.match?.season ?? 0)) || ((a.match?.episode ?? 0) - (b.match?.episode ?? 0));
const initials = (name: string) => name.split(" ").map((w) => w[0]).join("").slice(0, 2);

function Episodes({ detail, upNext, onVersions }: { detail: TitleDetail; upNext?: { season: number }; onVersions: (t: GetTarget) => void }) {
  const lib = useLibrary();
  const get = useGetAndWatch();
  const { item } = detail;
  // Open on the episode asked for (an Up Next card that isn't in put.io), else the season being watched (Up Next's,
  // or the latest started episode's), else the first.
  const [params] = useSearchParams();
  const asked = Number(params.get("season")) || undefined;
  const askedEpisode = Number(params.get("episode")) || undefined;
  const watching = upNext?.season ?? lib.matching(item.tmdbID).filter((e) => lib.resumeSeconds(e) >= 30 && e.match?.season !== undefined).sort(byEpisode).pop()?.match?.season;
  const [season, setSeason] = useState(() => [asked, watching].find((n) => n !== undefined && detail.seasons.some((s) => s.number === n)) ?? detail.seasons[0]?.number ?? 1);
  const episodes = useQuery({ queryKey: ["season", item.tmdbID, season], queryFn: () => tmdb.season(item.tmdbID, season), staleTime: 60 * 60_000 });
  // Scrolled to once its row is there.
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !askedEpisode || season !== asked || !episodes.data) return;
    scrolled.current = true;
    document.getElementById(`episode-${askedEpisode}`)?.scrollIntoView({ block: "center" });
  }, [askedEpisode, asked, season, episodes.data]);
  const inSeason = lib.matching(item.tmdbID, season);
  // Seen per episode: a copy here watched, or its watched mark when its file is gone.
  const seen = lib.watchedEpisodes(item.tmdbID, season);
  // One rule for every season: each aired episode is in put.io. The shown season's episode list says what aired
  // (another's when loaded before), else TMDB's last aired episode and the season's episode count.
  const queryClient = useQueryClient();
  const today = new Date().toISOString().slice(0, 10);
  const wholeSeason = (n: number) => {
    const list = n === season ? episodes.data : queryClient.getQueryData<Episode[]>(["season", item.tmdbID, n]);
    const aired = airedEpisodes(n, { episodes: list, episodeCount: detail.seasons.find((s) => s.number === n)?.episodeCount, lastAired: detail.lastEpisode, today });
    // put.io's own copies only: a season on a media server can still be got into put.io.
    const have = putioEpisodes(lib.matching(item.tmdbID, n));
    return wholeSeasonInPutio(have, aired);
  };
  const haveAll = wholeSeason(season);
  const best = Math.max(...(episodes.data ?? []).map((e) => e.rating ?? 0));
  const target: GetTarget = { item, imdbID: detail.imdbID, season };
  // Marks: where each season and episode is with put.io.
  const { live, pending, stalled } = useTransfers();
  const packs = settledPacks();
  const bad = badReleases();
  const seasonMarks = new Map(detail.seasons.map((s) => [s.number, seasonMark(pending, live, item.tmdbID, s.number, wholeSeason(s.number), stalled)]));
  const optionText = (n: number, name: string) => {
    const mark = seasonMarks.get(n);
    if (!mark) return name;
    return `${name} · ${mark.text ?? (mark.state.kind === "ready" ? "In put.io" : "Downloading")}`;
  };
  const selectedMark = seasonMarks.get(season);
  const getting = detail.seasons.flatMap((s) => {
    const t = seasonTransfer(pending, live, item.tmdbID, s.number);
    return t ? [{ number: s.number, transfer: t }] : [];
  });
  /** The episode's own download, failed and worth trying again. */
  const failedOf = (episode: number, files: LibraryEntry[]): PutioTransfer | undefined => {
    const t = transferFor(pending, live, item.tmdbID, season, episode);
    return t && !files.some(isPutioEntry) && canRetry(t, pending.find((x) => x.transferID === t.id), bad) ? t : undefined;
  };
  const markOf = (episode: number, files: LibraryEntry[]): MarkState | undefined => {
    const t = transferFor(pending, live, item.tmdbID, season, episode);
    const p = t && pending.find((x) => x.transferID === t.id);
    return episodeMark(t, {
      inPutio: files.some(isPutioEntry), stalled: t ? stalled.has(t.id) : false,
      fake: t ? isFakeTransfer(t, p, bad) : false, packMissing: t ? packs[t.id]?.kind === "missing" : false,
    });
  };

  return (
    <section className="episodes" aria-labelledby="season-heading">
      <div className="episodes-head">
        <h2 id="season-heading" className="season-select">
          <label className="visually-hidden" htmlFor="season">Season</label>
          <select id="season" value={season} onChange={(e) => setSeason(Number(e.target.value))}>
            {detail.seasons.map((s) => <option key={s.number} value={s.number}>{optionText(s.number, s.name)}</option>)}
          </select>
          {selectedMark && <DownloadMark state={selectedMark.state} label={selectedMark.state.kind === "downloading" && !selectedMark.text ? "Episodes downloading" : undefined} />}
        </h2>
        {!haveAll && get.canGet && (
          <div className="actions">
            <button type="button" className="pill" disabled={get.busy} onClick={() => get.getBest(target)}><CloudDown />{get.busy ? "Getting…" : "Get season"}</button>
            <button type="button" className="pill" onClick={() => onVersions(target)}><LayersIcon />Versions</button>
          </div>
        )}
      </div>
      {getting.map(({ number, transfer }) => (
        <p key={number} className="season-getting small">
          <DownloadMark state={markFor(transfer, stalled.has(transfer.id))} />Getting Season {number} · {statusText(transfer, stalled.has(transfer.id))}
        </p>
      ))}
      {!haveAll && get.canGet && <FailedDownload tmdbID={item.tmdbID} season={season} />}
      {episodes.isLoading && <p className="muted">Loading episodes…</p>}
      {(episodes.data ?? []).map((ep) => {
        const files = inSeason.filter((f) => f.match?.episode === ep.number);
        return (
          <EpisodeRow key={ep.number} detail={detail} season={season} episode={ep} isBest={best > 0 && ep.rating === best}
            files={files} done={seen.has(ep.number)} mark={markOf(ep.number, files)} failed={failedOf(ep.number, files)} onVersions={onVersions} />
        );
      })}
    </section>
  );
}

/** The title's (or season's) last download failed: why, and Retry. */
function FailedDownload({ tmdbID, season }: { tmdbID: number; season?: number }) {
  const { live, pending } = useTransfers();
  const { busy, retry } = useRetryDownloads();
  const t = transferFor(pending, live, tmdbID, season);
  if (!t || !canRetry(t, pending.find((p) => p.transferID === t.id), badReleases())) return null;
  return (
    <p className="download-failed small">
      <DownloadMark state={markFor(t)} />
      <span className="error-text">{season !== undefined ? `Season ${season} didn't` : "Didn't"} download{t.error_message ? `: ${t.error_message}` : "."}</span>
      <button type="button" className="pill pill-small" disabled={busy.size > 0} onClick={() => void retry([t])}><RefreshIcon size={16} />{busy.size ? "Retrying…" : "Retry"}</button>
    </p>
  );
}

/** Your own rating of a movie (opens the editor), or "Rate" once it's watched. */
function YourRating({ titleKey: key, item, watched, onRate }: { titleKey: string | undefined; item: { kind: MediaKind; tmdbID: number }; watched: boolean; onRate: () => void }) {
  const line = ratingLine({ isMovie: item.kind === "movie", mine: useYourRating(key), imdb: useIMDbRating(item.kind, item.tmdbID), watched });
  return (
    <>
      {line.mine !== undefined && <button type="button" className="your-rating" onClick={onRate}>★ {line.mine} Your rating</button>}
      {line.imdb !== undefined && <span className="your-rating" aria-label={`Your IMDb rating, ${line.imdb} out of 10`}>★ {line.imdb} on IMDb</span>}
      {line.rate && <button type="button" className="your-rating" onClick={onRate}>Rate</button>}
    </>
  );
}

function EpisodeRow({ detail, season, episode, files, isBest, done, mark, failed, onVersions }: {
  detail: TitleDetail; season: number; episode: Episode; files: LibraryEntry[]; isBest: boolean; done: boolean; mark?: MarkState; failed?: PutioTransfer; onVersions: (t: GetTarget) => void;
}) {
  const lib = useLibrary();
  const get = useGetAndWatch();
  const { busy, retry } = useRetryDownloads();
  const kids = useKids().active;
  const [menu, setMenu] = useState(false);
  const profileID = useProfiles().active?.id ?? "";
  const key = titleKey({ tmdbID: detail.item.tmdbID, kind: "tv", season, episode: episode.number });
  const yours = useYourRating(key);
  const watched = lib.bestCopy(files);
  const estimate = episode.runtimeMinutes ? episode.runtimeMinutes * 60 : undefined;
  const fraction = watched ? lib.watchedFraction(watched, estimate) ?? (done ? 1 : undefined) : undefined;
  const remaining = watched ? lib.remainingSeconds(watched, estimate) : undefined;
  const resume = watched ? lib.resumeSeconds(watched) : 0;
  const target: GetTarget = { item: detail.item, imdbID: detail.imdbID, season, episode: episode.number };
  const upcoming = episode.airDate && episode.airDate > new Date().toISOString().slice(0, 10);

  return (
    <div className="episode" id={`episode-${episode.number}`}>
      <div className="episode-still">
        <div className="still">
          {episode.stillPath ? <img src={image(episode.stillPath, "w500")} alt="" loading="lazy" /> : <div className="still-fallback" />}
          {resume >= 30 && remaining !== undefined && <span className="chip-left"><PlayIcon size={10} />{leftLabel(remaining)}</span>}
          {done && resume < 30 && <WatchedChip />}
        </div>
        {fraction !== undefined && <WatchedBar fraction={fraction} />}
      </div>
      <div className="episode-text">
        <div className="episode-title">{episode.number}. {episode.name} <DownloadMark state={mark} withText /></div>
        <div className="meta-row small">
          {episode.rating ? <span className="strong">★ {episode.rating.toFixed(1)}</span> : null}
          {yours !== undefined && <span className="your-rating" aria-label={`Your rating: ${yours} out of 10`}>★ {yours}</span>}
          {runtime(episode.runtimeMinutes) && <span className="muted">{runtime(episode.runtimeMinutes)}</span>}
          {upcoming && <span className="muted">Airs {episode.airDate}</span>}
          {isBest && <span className="best">★ Best of season</span>}
        </div>
        {episode.overview && <p className="episode-overview">{episode.overview}</p>}
      </div>
      <div className="episode-actions">
        {watched ? (
          <Link to={playPath(watched.id)} className="round-button round-primary" aria-label={`Play episode ${episode.number}`}><PlayIcon /></Link>
        ) : failed && get.canGet ? (
          <button type="button" className="round-button" disabled={busy.size > 0} aria-label={`Retry episode ${episode.number}`} title="Retry" onClick={() => void retry([failed])}><RefreshIcon size={20} /></button>
        ) : !upcoming && get.canGet ? (
          <button type="button" className="round-button" disabled={get.busy} aria-label={`Get episode ${episode.number}`} onClick={() => get.getBest(target)}><CloudDown size={20} /></button>
        ) : null}
        {/* A Kids profile: Start Over only (no rating, no links out); Choose a Version needs the Get gate open. */}
        {(!kids || watched) && <div className="menu-anchor">
          <button type="button" className="round-button round-quiet" aria-label={`More for episode ${episode.number}`} aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreIcon /></button>
          {menu && (
            <div className="menu" role="menu" onMouseLeave={() => setMenu(false)}>
              {watched && <Link role="menuitem" to={`${playPath(watched.id)}?from=0`}><PlayIcon size={14} />Start Over</Link>}
              {key && <button type="button" role="menuitem" onClick={() => {
                setMenu(false);
                openRatingEditor({ key, titleLine: titleLine(detail.item.title, season, episode.number, episode.name), profileID, tmdbID: detail.item.tmdbID, kind: "tv", season, episode: episode.number });
              }}><StarIcon size={14} />{yours !== undefined ? "Change Rating…" : "Rate…"}</button>}
              {get.canGet && <button type="button" role="menuitem" onClick={() => { setMenu(false); onVersions(target); }}><LayersIcon size={14} />Choose a Version…</button>}
              {!kids && <a role="menuitem" href={`https://www.themoviedb.org/tv/${detail.item.tmdbID}/season/${season}/episode/${episode.number}`} target="_blank" rel="noreferrer"><InfoIcon size={14} />Episode on TMDB</a>}
            </div>
          )}
        </div>}
      </div>
    </div>
  );
}
