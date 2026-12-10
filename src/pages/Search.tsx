import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { uniqueItems } from "../api/lists/titles";
import { image, tmdb } from "../api/tmdb";
import { PosterCard, titlePath } from "../components/Cards";
import { useGetGate, VersionsDialog, type GetTarget } from "../components/GetAndWatch";
import { CloseIcon, PlayIcon, SearchIcon } from "../components/Icons";
import { TopBar } from "../components/TopBar";
import { itemRef } from "../lib/kids/kidsAccess";
import { noteSearch, recentSearches, subscribeRecentSearches } from "../lib/recentSearches";
import { useKids } from "../state/kids";
import { useInLibrary, useInPutio } from "./Home";

/** A Kids profile's search reads further pages by itself while fewer than this many titles show (the ones not rated
 * for the child's age are left out), up to `KIDS_SEARCH_PAGES` pages. Native has no cap; TMDB has up to 500 pages. */
export const KIDS_SEARCH_TARGET = 20;
export const KIDS_SEARCH_PAGES = 5;

function useDebounced(value: string, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export function Search() {
  const [query, setQuery] = useState("");
  const recent = useSyncExternalStore(subscribeRecentSearches, recentSearches);
  const [versions, setVersions] = useState<GetTarget | null>(null);
  const q = useDebounced(query.trim(), 300);
  const kids = useKids();
  const results = useInfiniteQuery({
    queryKey: ["search-pages", q],
    queryFn: ({ pageParam }) => tmdb.searchPage(q, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    enabled: q.length > 1,
    staleTime: 10 * 60_000,
  });
  const trending = useQuery({ queryKey: ["trending", "all"], queryFn: () => tmdb.trending("all"), staleTime: 24 * 60 * 60_000 });
  const inPutio = useInPutio();
  const inLibrary = useInLibrary();
  const get = useGetGate();
  const found = uniqueItems((results.data?.pages ?? []).flatMap((p) => p.items));
  const shown = kids.visibleItems(found);
  const checking = kids.checking(found, itemRef);
  const [top, ...rest] = shown;
  // A Kids profile: the next page once this one's ratings are in, while few titles show.
  const pagesRead = results.data?.pages.length ?? 0;
  const wantsMore = kids.active && !checking && shown.length < KIDS_SEARCH_TARGET && pagesRead < KIDS_SEARCH_PAGES
    && Boolean(results.hasNextPage) && !results.isFetching;
  const { fetchNextPage } = results;
  useEffect(() => { if (wantsMore) void fetchNextPage(); }, [wantsMore, fetchNextPage, pagesRead]);

  const remember = () => noteSearch(q);

  return (
    <div className="page">
      <TopBar />
      <div className="page-body narrow">
        <form className="search-field" role="search" onSubmit={(e) => { e.preventDefault(); remember(); }}>
          <SearchIcon size={20} />
          <label className="visually-hidden" htmlFor="q">Search movies, shows and people</label>
          <input id="q" type="search" autoFocus placeholder="Movies, shows, people" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="icon-button icon-button-plain" aria-label="Clear search" onClick={() => setQuery("")}><CloseIcon /></button>}
        </form>

        <div className="chips">
          {/* No release search while the Get gate is closed (a Kids profile, no put.io, no sources on). */}
          {q && get.canGet && (
            <button type="button" className="pill"
              onClick={() => { remember(); setVersions({ item: { tmdbID: 0, kind: "movie", title: q }, text: q }); }}>
              Search releases for “{q}”
            </button>
          )}
          {!q && recent.length > 0 && <span className="muted small">Recent</span>}
          {!q && recent.map((r) => <button key={r} type="button" className="chip" onClick={() => setQuery(r)}>{r}</button>)}
        </div>

        {q.length > 1 && kids.active && !shown.length && (checking || results.isFetching) && <p className="muted" role="status">Loading…</p>}
        {q.length > 1 && results.isSuccess && !shown.length && !checking && !wantsMore && !results.isFetching
          && !(kids.active && results.hasNextPage) && <p className="muted">No movies or shows match “{q}”.</p>}

        {top && (
          <section className="stack-small">
            <h2 className="eyebrow">TOP RESULT</h2>
            <Link to={titlePath(top)} className="top-result">
              {top.posterPath ? <img src={image(top.posterPath, "w185")} alt="" /> : <div className="top-result-fallback" />}
              <div className="top-result-text">
                <div className="top-result-title">{top.title}</div>
                <div className="muted small">{top.kind === "tv" ? "Series" : "Movie"}{top.year ? ` · ${top.year}` : ""}{inPutio(top) ? " · In put.io" : ""}</div>
                {top.overview && <p className="clamp-3">{top.overview}</p>}
              </div>
              <span className="pill pill-primary pill-small"><PlayIcon size={12} />{inLibrary(top) || !get.canGet ? "Open" : "Get & Watch"}</span>
            </Link>
          </section>
        )}

        {rest.length > 0 && (
          <section className="stack-small">
            <h2>Movies &amp; shows</h2>
            <div className="grid">{rest.map((i) => <PosterCard key={`${i.kind}-${i.tmdbID}`} item={i} inPutio={inPutio(i)} />)}</div>
          </section>
        )}

        {/* A Kids profile past its automatic pages (or with enough showing): the rest on request. */}
        {q.length > 1 && kids.active && results.hasNextPage && !wantsMore && !checking && (
          <div className="lists-more">
            <button type="button" className="pill" disabled={results.isFetchingNextPage} onClick={() => void fetchNextPage()}>
              {results.isFetchingNextPage ? "Loading…" : "Show more"}
            </button>
          </div>
        )}

        {!q && trending.data && kids.visibleItems(trending.data).length > 0 && (
          <section className="stack-small">
            <h2>Trending</h2>
            <div className="grid">{kids.visibleItems(trending.data).slice(0, 18).map((i) => <PosterCard key={`${i.kind}-${i.tmdbID}`} item={i} inPutio={inPutio(i)} />)}</div>
          </section>
        )}
      </div>
      {versions && <VersionsDialog target={versions} onClose={() => setVersions(null)} />}
    </div>
  );
}
