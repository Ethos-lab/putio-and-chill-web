/** MDBList's pages (native MDBListViews): every list for a kind, a chart, and one list. Without a key they show
 * "Connect MDBList in Settings."; when MDBList refuses, is busy or can't be reached, they say so and offer Try
 * Again. */
import { Link, Navigate, useParams } from "react-router-dom";
import { useHasMDBList, useMDBChart, useMDBListItems, useMDBLists } from "../api/lists/mdbQueries";
import { CHARTS, chartCredit, chartTitle, type MDBItem } from "../api/mdblist";
import type { MediaKind } from "../api/tmdb";
import { PosterCard } from "../components/Cards";
import { ChartCard, ListCard } from "../components/MDBRows";
import { TopBar } from "../components/TopBar";
import { isMDBChart, listDetail, listHeadingDetail, listsPageSections } from "../lib/mdbLists";
import { useKids } from "../state/kids";
import { useInPutio } from "./Home";
import { Heading, KIDS_AUTO_PAGES, MoreButton, Status } from "./ListPage";
import "../styles/lists.css";

const kindOf = (value?: string): MediaKind | undefined => (value === "movie" || value === "tv" ? value : undefined);
const ref = (t: MDBItem) => ({ tmdbID: t.item.tmdbID, kind: t.item.kind });

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="page">
      <TopBar back />
      <div className="page-body narrow">{children}</div>
    </div>
  );
}

function NoKey() {
  return (
    <p className="muted lists-problem" role="status">
      <Link to="/settings?page=services">Connect MDBList in Settings.</Link>
    </p>
  );
}

function Problem({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="lists-more lists-problem" role="status">
      <p className="muted">{message}</p>
      <button type="button" className="pill" onClick={onRetry}>Try Again</button>
    </div>
  );
}

export function MDBListsPage() {
  const kind = kindOf(useParams().kind);
  const hasKey = useHasMDBList();
  const lists = useMDBLists(Boolean(kind));
  if (!kind) return <Navigate to="/" replace />;
  const sections = lists.data ? listsPageSections(kind, lists.data.popular, lists.data.curated) : [];
  return (
    <Shell>
      <Heading eyebrow="MDBLIST" title={kind === "tv" ? "TV Lists" : "Movie Lists"} />
      {!hasKey ? <NoKey /> : (
        <>
          <section className="lists-section">
            <h2 className="lists-section-title">Charts</h2>
            <div className="lists-cards">
              {CHARTS.map((c) => <ListCard key={c} to={`/mdblist/chart/${kind}/${c}`} name={chartTitle[c]} detail="Chart · updated daily" />)}
            </div>
          </section>
          {lists.isError && !lists.data
            ? <Problem message="Couldn't load MDBList's lists." onRetry={() => void lists.refetch()} />
            : <Status loading={lists.isPending} failed={false} empty={false} />}
        </>
      )}
      {hasKey && sections.map((s) => (
        <section key={s.title} className="lists-section">
          <h2 className="lists-section-title">{s.title}</h2>
          <div className="lists-cards">{s.lists.map((l) => <ListCard key={l.id} to={`/mdblist/list/${l.id}`} name={l.name} detail={listDetail(l)} />)}</div>
        </section>
      ))}
      {hasKey && <p className="lists-credit">Lists from MDBList</p>}
    </Shell>
  );
}

export function MDBChartPage() {
  const params = useParams();
  const kind = kindOf(params.kind);
  const chart = isMDBChart(params.chart) ? params.chart : undefined;
  const hasKey = useHasMDBList();
  const query = useMDBChart(chart ?? "trending", kind ?? "movie", Boolean(kind && chart));
  const inPutio = useInPutio();
  const kids = useKids();
  if (!kind || !chart) return <Navigate to="/" replace />;
  const all = query.data ?? [];
  const shown = kids.visible(all, ref);
  const checking = kids.checking(all, ref);
  const failed = query.isError && !query.data;
  return (
    <Shell>
      <Heading eyebrow="MDBLIST CHART" title={chartTitle[chart]} note={`${kind === "tv" ? "Series" : "Movies"} · ${chartCredit(chart)}`} />
      {!hasKey ? <NoKey /> : failed
        ? <Problem message="Couldn't load this chart." onRetry={() => void query.refetch()} />
        : <Status loading={query.isPending || (checking && !shown.length)} failed={false} empty={Boolean(query.data) && !shown.length} />}
      {hasKey && <div className="grid lists-grid">
        {shown.map((t) => <ChartCard key={`${t.item.kind}-${t.item.tmdbID}`} t={t} inPutio={inPutio(t.item)} showRank />)}
      </div>}
      {hasKey && <p className="lists-credit">{chartCredit(chart)}</p>}
    </Shell>
  );
}

export function MDBListPage() {
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const hasKey = useHasMDBList();
  const lists = useMDBLists(valid);
  const items = useMDBListItems(valid ? id : 0);
  const inPutio = useInPutio();
  const kids = useKids();
  if (!valid) return <Navigate to="/" replace />;
  const info = [...(lists.data?.popular ?? []), ...(lists.data?.curated ?? [])].find((l) => l.id === id);
  const all = items.data?.pages.flatMap((p) => p.items) ?? [];
  const shown = kids.visible(all, ref).map((t) => t.item);
  const checking = kids.checking(all, ref);
  const complete = Boolean(items.data) && !items.hasNextPage;
  const pages = items.data?.pages.length ?? 0;
  const failed = items.isError && !items.data;
  return (
    <Shell>
      <Heading eyebrow="MDBLIST" title={info?.name ?? "MDBList"} note={listHeadingDetail(info, { active: kids.active, complete: complete && !checking, shown: shown.length })} />
      {info?.summary && <p className="muted lists-summary">{info.summary}</p>}
      {!hasKey ? <NoKey /> : failed
        ? <Problem message="Couldn't load this list." onRetry={() => void items.refetch()} />
        : <Status loading={items.isPending || (checking && !shown.length)} failed={false} empty={false} />}
      {complete && all.length === 0 && <p className="muted" role="status">Nothing in this list yet.</p>}
      <div className="grid lists-grid">
        {shown.map((item) => <div key={`${item.kind}-${item.tmdbID}`} className="lists-grid-cell"><PosterCard item={item} inPutio={inPutio(item)} /></div>)}
      </div>
      {items.isFetchNextPageError ? (
        <Problem message="Couldn't load more." onRetry={() => void items.fetchNextPage()} />
      ) : (
        <MoreButton hasMore={Boolean(items.hasNextPage)} loading={items.isFetchingNextPage} onMore={() => void items.fetchNextPage()}
          auto={!kids.active || (!checking && pages <= KIDS_AUTO_PAGES)} />
      )}
      <p className="lists-credit">From MDBList</p>
    </Shell>
  );
}
