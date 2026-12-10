import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { IMDbPrivateError } from "../api/lists/imdb";
import { useChart, useIMDbWatchlist, useLatest, useRankedResolved, useResolved, useTmdbListPages } from "../api/lists/queries";
import { localDay, shortDate, tmdbListSpec } from "../api/lists/tmdbLists";
import { charts } from "../api/lists/trakt";
import type { CatalogItem, MediaKind } from "../api/tmdb";
import { Poster, PosterCard, titlePath } from "../components/Cards";
import { CheckIcon, ChevronRight } from "../components/Icons";
import { NotAvailable } from "../components/NotAvailable";
import { TopBar } from "../components/TopBar";
import { useSettings } from "../lib/settings";
import { useMyList } from "../state/hooks";
import { useKids } from "../state/kids";
import { rankedRef, useInPutio } from "./Home";
import "../styles/lists.css";

/** "See all" for any row: /list/tmdb/:id (TMDB, page by page), /list/trakt/:chart (ranked), /list/latest/:kind,
 * /list/imdb/watchlist and /list/mylist/all. */
export function ListPage() {
  const { source = "", id = "" } = useParams();
  return (
    <div className="page">
      <TopBar back />
      <div className="page-body narrow">
        {source === "tmdb" ? <TmdbList id={id} />
          : source === "trakt" && charts[id] ? <ChartList id={id} />
          : source === "latest" && (id === "movie" || id === "tv") ? <LatestList kind={id} />
          : source === "imdb" ? <IMDbList />
          : source === "mylist" ? <MyListList />
          : <Missing />}
      </div>
    </div>
  );
}

function Heading({ eyebrow, title, note }: { eyebrow?: string; title: string; note?: string }) {
  return (
    <div className="page-title">
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h1 className="display-small">{title}</h1>
      {note && <p className="muted small lists-note">{note}</p>}
    </div>
  );
}

function Missing() {
  return (
    <>
      <Heading title="List not found" />
      <p className="muted">This list isn't available. <Link to="/">Back to Home</Link></p>
    </>
  );
}

function Status({ loading, failed, empty, children }: { loading: boolean; failed: boolean; empty: boolean; children?: React.ReactNode }) {
  if (loading) return <p className="muted" role="status">Loading…</p>;
  if (failed) return <p className="muted" role="status">{children ?? "Couldn't load this list. Try again later."}</p>;
  if (empty) return <p className="muted" role="status">Nothing here yet.</p>;
  return null;
}

/** In a Kids profile, how many more pages load by themselves while the end of the grid stays near (titles that aren't
 * rated for the child's age leave it short); after that, Show more. */
export const KIDS_AUTO_PAGES = 10;

/** Loads more when the end of the grid comes near; the button does the same for keyboards and screen readers.
 * `auto` false: the button only (a Kids profile waiting for ratings, or past its automatic pages). */
function MoreButton({ hasMore, loading, onMore, auto = true }: { hasMore: boolean; loading: boolean; onMore: () => void; auto?: boolean }) {
  const sentinel = useRef<HTMLDivElement>(null);
  const latest = useRef(onMore);
  latest.current = onMore;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loading || !auto || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) latest.current();
    }, { rootMargin: "800px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, auto]);
  if (!hasMore) return null;
  return (
    <div ref={sentinel} className="lists-more">
      <button type="button" className="pill" disabled={loading} onClick={onMore}>{loading ? "Loading…" : "Show more"}</button>
    </div>
  );
}

/** Posters (a Kids profile: only titles rated for the child's age). */
function Grid({ items: all, dates }: { items: CatalogItem[]; dates?: Map<string, string | undefined> }) {
  const inPutio = useInPutio();
  const items = useKids().visibleItems(all);
  return (
    <div className="grid lists-grid">
      {items.map((item) => {
        const date = shortDate(dates?.get(`${item.kind}-${item.tmdbID}`));
        return (
          <div key={`${item.kind}-${item.tmdbID}`} className="lists-grid-cell">
            <PosterCard item={item} inPutio={inPutio(item)} />
            {date && <time className="lists-date" dateTime={dates?.get(`${item.kind}-${item.tmdbID}`)}>{date}</time>}
          </div>
        );
      })}
    </div>
  );
}

// MARK: Sources

function TmdbList({ id }: { id: string }) {
  const [params] = useSearchParams();
  const spec = tmdbListSpec(id);
  const pages = useTmdbListPages(id, Boolean(spec));
  const kids = useKids();
  if (!spec) return <Missing />;
  const today = localDay(new Date());
  // Coming Soon and Premiering Soon: only what hasn't come out yet.
  const dated = (pages.data?.pages ?? []).flatMap((p) => p.dated).filter((d) => !spec.dated || (d.date ?? "") >= today);
  // TMDB pages can repeat a title when popularity shifts between requests.
  const seen = new Set<string>();
  const unique = dated.filter((d) => {
    const key = `${d.item.kind}-${d.item.tmdbID}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const items = unique.map((d) => d.item);
  const dates = spec.dated ? new Map(unique.map((d) => [`${d.item.kind}-${d.item.tmdbID}`, d.date])) : undefined;
  // A Kids profile: "nothing here" and the next page wait for the ratings.
  const checking = kids.checking(items, itemRefOf);
  const shown = kids.visibleItems(items);
  const loaded = pages.data?.pages.length ?? 0;
  return (
    <>
      <Heading eyebrow={spec.kind === "tv" ? "TV" : spec.kind === "movie" ? "MOVIES" : undefined} title={params.get("title") || spec.title} />
      <Status loading={pages.isLoading || (checking && !shown.length)} failed={pages.isError}
        empty={!shown.length && !(kids.active && pages.hasNextPage)} />
      {shown.length > 0 && <Grid items={items} dates={dates} />}
      <MoreButton hasMore={Boolean(pages.hasNextPage)} loading={pages.isFetchingNextPage} onMore={() => void pages.fetchNextPage()}
        auto={!kids.active || (!checking && loaded <= KIDS_AUTO_PAGES)} />
    </>
  );
}

const STEP = 40;
const itemRefOf = (item: CatalogItem) => ({ tmdbID: item.tmdbID, kind: item.kind });

/** IMDb Top 250 as a ranked list, like the iPhone app's chart page. */
function ChartList({ id }: { id: string }) {
  const chart = charts[id];
  const [count, setCount] = useState(STEP);
  const entries = useChart(id);
  const ranked = useRankedResolved(id, entries.data, count);
  const inPutio = useInPutio();
  const kids = useKids();
  const total = entries.data?.length ?? 0;
  // A Kids profile: by each entry's TMDB id; the titles count and "nothing here" leave out what's hidden.
  const shown = ranked.data ? kids.visible(ranked.data, rankedRef) : undefined;
  const checking = kids.checking(ranked.data ?? [], rankedRef);
  return (
    <>
      <Heading eyebrow="IMDB TOP 250" title={chart.kind === "tv" ? "TV Shows" : "Movies"}
        note={total && !kids.active ? `${total} titles, ranked by IMDb users` : "Ranked by IMDb users"} />
      <Status loading={entries.isLoading || (ranked.isLoading && !ranked.data) || (checking && !shown?.length)} failed={entries.isError}
        empty={!total || (kids.active && Boolean(ranked.data) && !shown?.length && count >= total)}>
        Couldn't load the chart. Try again later.
      </Status>
      {shown && shown.length > 0 && (
        <ol className="chart-list">
          {shown.map(({ entry, item }) => {
            const body = (
              <>
                <span className={`chart-rank chart-rank-${Math.min(entry.rank ?? 99, 4)}`} aria-hidden="true">{entry.rank}</span>
                <div className="chart-poster"><Poster path={item?.posterPath} title={entry.title} /></div>
                <div className="chart-text">
                  <div className="chart-title">{entry.title}</div>
                  <div className="meta-row small">
                    {entry.year && <span>{entry.year}</span>}
                    {item?.rating ? <span>★ {item.rating.toFixed(1)}</span> : null}
                    {item && inPutio(item) && <span className="in-putio"><CheckIcon size={14} />In put.io</span>}
                  </div>
                  {item?.overview && <p className="chart-overview">{item.overview}</p>}
                </div>
                {item && <ChevronRight size={16} />}
              </>
            );
            return (
              <li key={`${entry.rank}-${entry.imdbID ?? entry.title}`}>
                {item
                  ? <Link to={titlePath(item)} className="chart-row" aria-label={`Number ${entry.rank}, ${entry.title}`}>{body}</Link>
                  : <div className="chart-row">{body}</div>}
              </li>
            );
          })}
        </ol>
      )}
      <MoreButton hasMore={count < total && Boolean(ranked.data)} loading={ranked.isFetching} onMore={() => setCount((c) => c + STEP)}
        auto={!kids.active || (!checking && count <= STEP * KIDS_AUTO_PAGES)} />
      {total > 0 && <p className="lists-credit">Lists from Trakt</p>}
    </>
  );
}

function LatestList({ kind }: { kind: MediaKind }) {
  const [count, setCount] = useState(STEP);
  const titles = useLatest(kind);
  const resolved = useResolved(`latest-${kind}`, titles.data, count);
  const items = (resolved.data ?? []).filter((i) => i.kind === kind);
  const total = titles.data?.length ?? 0;
  const kids = useKids();
  const checking = kids.checking(items, itemRefOf);
  const shown = kids.visibleItems(items);
  return (
    <>
      <Heading eyebrow={kind === "tv" ? "TV" : "MOVIES"} title={kind === "tv" ? "Latest Shows" : "Latest Movies"}
        note="From MyMoviz, newest first" />
      <Status loading={titles.isLoading || (resolved.isLoading && !resolved.data) || (checking && !shown.length)} failed={titles.isError}
        empty={!shown.length && !(kids.active && count < total)} />
      {shown.length > 0 && <Grid items={items} />}
      <MoreButton hasMore={count < total && Boolean(resolved.data)} loading={resolved.isFetching} onMore={() => setCount((c) => c + STEP)}
        auto={!kids.active || (!checking && count <= STEP * KIDS_AUTO_PAGES)} />
    </>
  );
}

/** No IMDb in a Kids profile. */
function IMDbList() {
  return useKids().active ? <NotAvailable bare /> : <IMDbWatchlist />;
}

function IMDbWatchlist() {
  const settings = useSettings();
  const [count, setCount] = useState(60);
  const titles = useIMDbWatchlist(settings.imdbWatchlist);
  const resolved = useResolved(`imdb-${settings.imdbWatchlist}`, titles.data, count);
  const total = titles.data?.length ?? 0;
  if (!settings.imdbWatchlist) {
    return (
      <>
        <Heading title="IMDb Watchlist" />
        <p className="muted">Add the link to your public IMDb watchlist in <Link to="/settings">Settings</Link> to see it here.</p>
      </>
    );
  }
  return (
    <>
      <Heading eyebrow="IMDB" title="Watchlist" note={total ? `${total} titles` : undefined} />
      <Status loading={titles.isLoading || (resolved.isLoading && !resolved.data)} failed={titles.isError && !titles.data} empty={!resolved.data?.length}>
        {titles.error instanceof IMDbPrivateError ? titles.error.message : "Couldn't reach IMDb. Try again later."}
      </Status>
      {resolved.data && resolved.data.length > 0 && <Grid items={resolved.data} />}
      <MoreButton hasMore={count < total && Boolean(resolved.data)} loading={resolved.isFetching} onMore={() => setCount((c) => c + 60)} />
    </>
  );
}

function MyListList() {
  const myList = useMyList();
  const kids = useKids();
  const [filter, setFilter] = useState<"all" | MediaKind>("all");
  // A Kids profile: only titles rated for the child's age, counted as shown.
  const saved = kids.visibleItems(myList.items);
  const items = saved.filter((i) => filter === "all" || i.kind === filter);
  const checking = kids.checking(myList.items, itemRefOf);
  return (
    <>
      <Heading title="My List" note={checking && !saved.length ? undefined : `${saved.length} ${saved.length === 1 ? "title" : "titles"}`} />
      {saved.length > 0 && (
        <div className="segmented lists-segmented" role="group" aria-label="Show">
          {(["all", "movie", "tv"] as const).map((f) => (
            <button key={f} type="button" className={filter === f ? "segment segment-on" : "segment"} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "movie" ? "Movies" : "TV"}
            </button>
          ))}
        </div>
      )}
      {checking && !saved.length && <p className="muted" role="status">Loading…</p>}
      {!saved.length && !checking && <p className="muted">Titles you add with My List show up here.</p>}
      {items.length > 0 && <Grid items={items} />}
    </>
  );
}
