import { useTmdbList } from "../api/lists/queries";
import { curatedFor, curatedTitles, genres, tmdbListID } from "../api/lists/tmdbLists";
import type { MediaKind } from "../api/tmdb";
import { EntryCard } from "../components/Cards";
import { Hero } from "../components/Hero";
import { MDBChartShelf, MDBListsShelf } from "../components/MDBRows";
import { Shelf } from "../components/Shelf";
import { useLibrary } from "../state/hooks";
import { useKids } from "../state/kids";
import { ChartShelf, entryRef, LatestShelf, TmdbShelf } from "./Home";
import "../styles/lists.css";

/** Movies and TV in native's order: what's new (put.io, New to Stream, MyMoviz), the charts, then TMDB's lists and
 * genres. */
export function Browse({ kind }: { kind: MediaKind }) {
  const lib = useLibrary();
  const kids = useKids();
  // The slider: New Series for TV (fresh shows rather than long-running ones), Popular for movies.
  const featuredID = kind === "tv" ? tmdbListID.curated("tv", "new-series") : tmdbListID.popular("movie");
  const featured = useTmdbList(featuredID);
  const popular = useTmdbList(tmdbListID.popular(kind));
  const heroItems = featured.data?.items.some((i) => i.backdropPath) ? featured.data.items : popular.data?.items ?? [];
  const recent = kids.visible(lib.recentlyAdded(400).filter((e) => e.match?.kind === kind), entryRef).slice(0, 30);

  return (
    <div className="page">
      <Hero items={heroItems} label={kind === "tv" && heroItems === featured.data?.items ? "NEW SERIES" : "POPULAR"} />
      <div className="page-body page-body-under-hero">
        {recent.length > 0 && (
          <Shelf title="Recently Added to put.io" seeAll="/library">
            {recent.map((e) => <EntryCard key={e.id} entry={e} />)}
          </Shelf>
        )}
        <TmdbShelf id={tmdbListID.newReleases(kind)} title={kind === "tv" ? "New Episodes This Week" : "New to Stream"} />
        <LatestShelf kind={kind} />
        <MDBChartShelf chart="justwatch-streaming-charts" kind={kind} />
        <MDBChartShelf chart="trending" kind={kind} />
        <ChartShelf kind={kind} />
        <MDBChartShelf chart="anticipated" kind={kind} />
        <TmdbShelf id={tmdbListID.popular(kind)} title="Popular" />
        {curatedFor(kind).map((list) => <TmdbShelf key={list} id={tmdbListID.curated(kind, list)} title={curatedTitles[list]} />)}
        <TmdbShelf id={tmdbListID.topRated(kind)} title="Top Rated" />
        {genres[kind].map((g) => <TmdbShelf key={g.id} id={tmdbListID.genre(kind, g.id)} title={g.name} />)}
        <MDBListsShelf kind={kind} />
      </div>
    </div>
  );
}
