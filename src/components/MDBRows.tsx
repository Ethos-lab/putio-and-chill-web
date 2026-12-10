/** MDBList on Movies and TV (native MDBListViews): chart rows (ranked, with movement) and the Lists row. Hidden
 * without an MDBList key. */
import { Link } from "react-router-dom";
import { useHasMDBList, useMDBChart, useMDBLists } from "../api/lists/mdbQueries";
import { chartCredit, chartTitle, type MDBChart, type MDBItem } from "../api/mdblist";
import type { MediaKind } from "../api/tmdb";
import { listDetail, PAGE_CHARTS, rankChange, ROW_SIZE, rowLists, SEE_ALL_OVER } from "../lib/mdbLists";
import { RankedCard, RowSlot, useInPutio, useNearViewport } from "../pages/Home";
import { useKids } from "../state/kids";
import { CheckIcon } from "./Icons";
import { Poster, titlePath } from "./Cards";
import { Shelf } from "./Shelf";

const ref = (t: MDBItem) => ({ tmdbID: t.item.tmdbID, kind: t.item.kind });

const TOP_10: MDBChart = "justwatch-streaming-charts";

/** A chart title's poster card with its movement badge: the chart rows other than the Top 10, and every chart page
 * (which adds the small rank capsule, `showRank`). */
export function ChartCard({ t, inPutio, showRank = false }: { t: MDBItem; inPutio: boolean; showRank?: boolean }) {
  const change = rankChange(t.change);
  const label = t.rank !== undefined ? `Number ${t.rank}, ${t.item.title}${change ? `, ${change.label}` : ""}` : t.item.title;
  return (
    <Link to={titlePath(t.item)} className="card" title={t.item.title} aria-label={label}>
      <Poster path={t.item.posterPath} title={t.item.title}>
        {inPutio && <span className="badge-in-putio" role="img" aria-label="In put.io"><CheckIcon size={13} /></span>}
        {showRank && t.rank !== undefined && <span className="rank-capsule" aria-hidden="true">{t.rank}</span>}
        {change && <span className={`rank-change rank-change-${change.tone}`} aria-hidden="true">{change.text}</span>}
      </Poster>
      <span className="card-caption">{t.item.title}</span>
    </Link>
  );
}

export function MDBChartShelf({ chart, kind }: { chart: MDBChart; kind: MediaKind }) {
  const hasKey = useHasMDBList();
  const [slot, near] = useNearViewport<HTMLDivElement>();
  const query = useMDBChart(chart, kind, near);
  const inPutio = useInPutio();
  const kids = useKids();
  if (!hasKey) return null;
  const all = query.data ?? [];
  const shown = kids.visible(all.slice(0, ROW_SIZE), ref);
  if (!shown.length) return <RowSlot slot={slot} state={query.isError || query.data ? "empty" : "waiting"} />;
  const title = chartTitle[chart];
  return (
    <div className="lists-chart">
      <Shelf title={title} seeAll={all.length > SEE_ALL_OVER ? `/mdblist/chart/${kind}/${chart}` : undefined} seeAllLabel={`See all ${title}`}>
        {shown.map((t) => (chart === TOP_10 && t.rank !== undefined
          ? <RankedCard key={`${t.item.kind}-${t.item.tmdbID}`} rank={t.rank} title={t.item.title} item={t.item} inPutio={inPutio(t.item)} change={rankChange(t.change)} />
          : <ChartCard key={`${t.item.kind}-${t.item.tmdbID}`} t={t} inPutio={inPutio(t.item)} />))}
      </Shelf>
      <p className="lists-credit">{chartCredit(chart)}</p>
    </div>
  );
}

export function ListCard({ to, name, detail }: { to: string; name: string; detail: string }) {
  return (
    <Link to={to} className="list-card">
      <span className="list-card-name">{name}</span>
      <span className="list-card-detail">{detail}</span>
    </Link>
  );
}

export function MDBListsShelf({ kind }: { kind: MediaKind }) {
  const hasKey = useHasMDBList();
  const [slot, near] = useNearViewport<HTMLDivElement>();
  const query = useMDBLists(near);
  if (!hasKey) return null;
  if (!query.data) return <RowSlot slot={slot} state={query.isError ? "empty" : "waiting"} />;
  const lists = rowLists(kind, query.data.popular, query.data.curated);
  if (!lists.length) return null; // native hides the row when this kind has no lists
  return (
    <div className="lists-chart">
      <Shelf title="Lists" seeAll={`/mdblist/${kind}`} seeAllLabel="See all lists">
        {PAGE_CHARTS.map((c) => <ListCard key={c} to={`/mdblist/chart/${kind}/${c}`} name={chartTitle[c]} detail="Chart · updated daily" />)}
        {lists.map((l) => <ListCard key={l.id} to={`/mdblist/list/${l.id}`} name={l.name} detail={listDetail(l)} />)}
      </Shelf>
      <p className="lists-credit">Lists from MDBList</p>
    </div>
  );
}
