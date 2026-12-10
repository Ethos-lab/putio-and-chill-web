import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { image } from "../api/tmdb";
import type { PutioTransfer } from "../api/putio";
import { EntryCard, playPath, Poster, titlePath, WatchedChip } from "../components/Cards";
import { Menu, placeUnder, type MenuPlace } from "../components/files/Menu";
import { FixMatchDialog } from "../components/FixMatch";
import { retryMakingRoom } from "../components/MakeRoom";
import { CloseIcon, FolderIcon, MoreIcon, PlayIcon, RefreshIcon } from "../components/Icons";
import { TopBar } from "../components/TopBar";
import { countEpisodes } from "../lib/episodeCount";
import { bytes } from "../lib/format";
import type { LibraryEntry } from "../lib/library";
import { entriesRequest, type FixMatchRequest } from "../lib/matchOverrides";
import { badReleases } from "../lib/badReleases";
import { fakeMessage, isFakeTransfer } from "../lib/fakeDownloads";
import { isOutOfSpace } from "../lib/makeRoom";
import { settledPacks } from "../lib/seasonPack";
import { pendingTransfers, savePendingTransfers, type PendingTransfer } from "../lib/smartGet";
import { isDone, isFailed, statusText } from "../lib/transfers";
import { matchRef } from "../lib/kids/kidsAccess";
import { mediaServers } from "../lib/mediaServers/store";
import { gridHeading } from "./libraryText";
import { refreshAllLibraries, useAccount, useLibrary, useMyList, useToast } from "../state/hooks";
import { useKids } from "../state/kids";
import { usePutio, useSession } from "../state/session";
import { useEveryTransfer, useTransfers } from "../state/transfers";

type Filter = "all" | "movie" | "tv" | "other";
const entryRef = (e: LibraryEntry) => matchRef(e.match);

export function Library() {
  const lib = useLibrary();
  // put.io or a media server being read.
  const updating = lib.isRefreshing || lib.sourcesRefreshing;
  // Files and the downloads are put.io's: shown only when signed in.
  const { putio } = useSession();
  const readAt = Math.max(lib.updatedAt, lib.sourcesReadAt());
  const heading = gridHeading({ putio: Boolean(putio), mediaServers: mediaServers.hasAny() || lib.heldSourceKeys().length > 0 });
  const account = useAccount();
  const myList = useMyList();
  const [filter, setFilter] = useState<Filter>("all");
  const [cardMenu, setCardMenu] = useState<{ entries: LibraryEntry[]; label: string; place: MenuPlace } | null>(null);
  const [fixing, setFixing] = useState<FixMatchRequest | null>(null);
  const disk = putio ? account.data?.disk : undefined;
  // A Kids profile: matched files of titles rated for the child's age only; no Files, transfers, Make Room or Fix
  // Match (Update stays).
  const kids = useKids();
  const entries = kids.visible(lib.entries, entryRef);
  const checking = kids.checking(lib.entries, entryRef);
  const saved = kids.visibleItems(myList.items);

  // One card per movie or show (a show's card opens it); unmatched videos play.
  const groups = new Map<string, LibraryEntry[]>();
  for (const e of [...entries].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))) {
    const key = e.match ? `${e.match.kind}-${e.match.tmdbID}` : `f-${e.id}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const cards = [...groups.values()].filter((g) => {
    const kind = g[0].match?.kind ?? "other";
    return filter === "all" || kind === filter;
  });

  return (
    <div className="page">
      <TopBar />
      <div className="page-body narrow">
        <div className="library-head">
          <div className="stack-small">
            <h1 className="display-small">Library</h1>
            <div className="muted small">{updating ? lib.progressText || "Updating…" : readAt ? `Updated ${ago(readAt)}` : "Not read yet"}</div>
            {disk && (
              <>
                <div className="meter" role="img" aria-label={`${Math.round((disk.used / disk.size) * 100)}% of put.io storage used`}>
                  <div className="meter-fill" style={{ width: `${(disk.used / disk.size) * 100}%` }} />
                </div>
                <div className="small muted">put.io: {bytes(disk.used)} of {bytes(disk.size)} used · {bytes(disk.avail)} free{account.data?.trash_size ? ` · ${bytes(account.data.trash_size)} in Trash` : ""}</div>
              </>
            )}
          </div>
          <div className="actions">
            {putio && !kids.active && <Link to="/files" className="pill"><FolderIcon />Files</Link>}
            <button type="button" className="pill" disabled={updating} onClick={() => { void refreshAllLibraries(putio).then(() => { if (putio) void account.refetch(); }); }}>
              <RefreshIcon />{updating ? "Updating…" : "Update"}
            </button>
          </div>
        </div>

        {putio && !kids.active && <Transfers />}

        <section className="stack">
          <div className="section-head">
            {heading ? <h2>{heading}</h2> : <span />}
            <div className="segmented" role="tablist" aria-label="Show">
              {(["all", "movie", "tv", "other"] as Filter[]).map((f) => (
                <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? "segment segment-on" : "segment"} onClick={() => setFilter(f)}>
                  {{ all: "All", movie: "Movies", tv: "TV", other: "Other" }[f]}
                </button>
              ))}
            </div>
          </div>
          {!cards.length && !updating && checking && <p className="muted" role="status">Loading…</p>}
          {!cards.length && !updating && !checking && (
            <p className="muted">{kids.active ? "Nothing here yet." : "Nothing here yet. Get something from Home or Search and it shows up here."}</p>
          )}
          <div className="grid">
            {cards.map((g) => {
              const first = g[0];
              const label = first.match?.title ?? first.name;
              // Fix Match: a movie or file card is one file; a show card is all its files.
              const more = kids.active ? null : (
                <button type="button" className="round-button library-card-more" aria-label={`More for ${label}`} aria-haspopup="menu"
                  aria-expanded={cardMenu?.entries[0].id === first.id}
                  onClick={(e) => { const place = placeUnder(e.currentTarget); setCardMenu((open) => (open?.entries[0].id === first.id ? null : { entries: g, label, place })); }}>
                  <MoreIcon size={18} />
                </button>
              );
              if (first.match?.kind === "tv") {
                const item = { tmdbID: first.match.tmdbID, kind: "tv" as const, title: first.match.title };
                // Every episode in put.io watched.
                const allWatched = g.every((e) => lib.isWatched(e.id) && lib.resumeSeconds(e) < 30);
                // Episodes, not files: copies of one episode count once.
                const episodes = countEpisodes(g);
                return (
                  <div key={`tv-${first.match.tmdbID}`} className="library-card">
                    <Link to={titlePath(item)} className="card">
                      <Poster path={first.match.posterPath} title={first.match.title}><span className="count-badge">{episodes}</span>{allWatched && <WatchedChip />}</Poster>
                      <span className="card-caption">{first.match.title} · {episodes} episode{episodes === 1 ? "" : "s"}</span>
                    </Link>
                    {more}
                  </div>
                );
              }
              return <div key={first.id} className="library-card"><EntryCard entry={first} />{more}</div>;
            })}
          </div>
        </section>

        {cardMenu && !kids.active && (
          <Menu label={`Actions for ${cardMenu.label}`} place={cardMenu.place} onClose={() => setCardMenu(null)}
            items={[{ label: "Fix Match…", onSelect: () => setFixing(entriesRequest(cardMenu.entries)) }]} />
        )}
        {fixing && !kids.active && <FixMatchDialog request={fixing} onClose={() => setFixing(null)} />}

        {saved.length > 0 && (
          <section className="stack">
            <h2>My List</h2>
            <div className="grid">
              {saved.map((i) => (
                <Link key={`${i.kind}-${i.tmdbID}`} to={titlePath(i)} className="card"><Poster path={i.posterPath} title={i.title} /><span className="card-caption">{i.title}</span></Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function ago(time: number) {
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(time).toLocaleDateString();
}

/** Everything on its way to put.io (what Get & Watch sent first), live; finished ones play. The app-wide watcher
 * (state/transfers.tsx) reads put.io, looks finished downloads through and settles season packs. */
function Transfers() {
  const putio = usePutio();
  const toast = useToast();
  const client = useQueryClient();
  const transfers = useTransfers();
  // Fresh when the Library opens; every 5 s while anything downloads.
  useEveryTransfer();
  const { pending, stalled } = transfers;
  const bad = badReleases();

  const packs = settledPacks();
  const shown = transfers.live.filter((t) => !isDone(t) || pending.some((p) => p.transferID === t.id)).slice(0, 12);
  if (!shown.length) return null;

  /** put.io stopped it for lack of space: make room (asking first), then retry it. */
  async function makeRoom(t: PutioTransfer, p?: PendingTransfer) {
    try {
      toast(await retryMakingRoom(putio, t, p ?? { title: t.name ?? "This download", kind: "movie", tmdbID: 0 }));
      await client.invalidateQueries({ queryKey: ["transfers"] });
    } catch {
      toast("Couldn't retry it on put.io. Try again.");
    }
  }

  async function cancel(t: PutioTransfer) {
    try {
      await (isDone(t) || isFailed(t) ? putio.cleanTransfers([t.id]) : putio.cancelTransfers([t.id]));
      savePendingTransfers(pendingTransfers().filter((p) => p.transferID !== t.id));
      await client.invalidateQueries({ queryKey: ["transfers"] });
    } catch {
      toast("Couldn't change that transfer right now.");
    }
  }

  return (
    <section className="stack">
      <h2>Downloading to put.io</h2>
      <div className="transfers">
        {shown.map((t) => {
          const p = pending.find((x) => x.transferID === t.id);
          const fake = isDone(t) && isFakeTransfer(t, p, bad);
          const done = isDone(t) && !fake;
          const label = p ? `${p.title}${p.episode !== undefined ? ` · S${p.season} E${p.episode}` : p.season !== undefined ? ` · Season ${p.season}` : ""}` : t.name ?? "Transfer";
          const pack = packs[t.id];
          const missing = done && pack?.kind === "missing" ? pack.message : undefined;
          const status = fake ? fakeMessage : missing ?? (done ? "Ready to watch" : isFailed(t) ? t.error_message || "Didn't download" : statusText(t, stalled.has(t.id)));
          return (
            <div key={t.id} className="transfer">
              {p?.posterPath ? <img src={image(p.posterPath, "w185")} alt="" /> : <div className="transfer-fallback" />}
              <div className="transfer-text">
                <div className="strong clamp-1">{label}</div>
                <div className={missing ? "small muted" : done ? "small good" : fake || isFailed(t) ? "small error-text" : "small muted"}>{status}</div>
                {isFailed(t) && isOutOfSpace(t.error_message) && <button type="button" className="link-button small" onClick={() => void makeRoom(t, p)}>Make room &amp; retry</button>}
                {fake && p && p.tmdbID > 0 && <Link to={titlePath({ kind: p.kind, tmdbID: p.tmdbID })} className="small">Choose Another Version</Link>}
                {!done && !fake && !isFailed(t) && <div className="meter meter-thin"><div className="meter-fill" style={{ width: `${t.percent_done ?? 0}%` }} /></div>}
              </div>
              {done && t.file_id ? (
                // A pack plays the episode it was sent for (or a season's first); else a whole season opens in Files.
                pack?.kind === "play"
                  ? <Link to={playPath(pack.fileID)} className="round-button round-primary" aria-label={`Play ${label}`}><PlayIcon /></Link>
                  : (p?.season !== undefined && p.episode === undefined) || missing
                  ? <Link to={`/files/${t.file_id}`} className="round-button round-primary" aria-label={`Open ${label}`}><FolderIcon /></Link>
                  : <Link to={playPath(t.file_id)} className="round-button round-primary" aria-label={`Play ${label}`}><PlayIcon /></Link>
              ) : null}
              <button type="button" className="round-button round-quiet" aria-label={done || fake ? `Remove ${label} from this list` : `Cancel ${label}`} onClick={() => void cancel(t)}><CloseIcon /></button>
            </div>
          );
        })}
      </div>
      {transfers.isError && <p className="error-text small">Couldn't read transfers from put.io.</p>}
    </section>
  );
}
