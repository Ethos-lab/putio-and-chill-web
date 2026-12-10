import { useQueryClient } from "@tanstack/react-query";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useNavigate } from "react-router-dom";
import { enabledProviders, releaseKey, searchReleases, sortReleases, sourceName, type ReleaseSnapshot, type ReleaseSort } from "../api/sources";
import { fileListReader, fileRejection } from "../api/sources/fileLists";
import { normalizeHash } from "../api/sources/magnet";
import { proxyFetcher, type RecipeFetcher } from "../api/sources/recipes/fetcher";
import type { Release, ReleaseQuery } from "../api/sources/types";
import type { PutioTransfer } from "../api/putio";
import { hasTMDB, tmdb } from "../api/tmdb";
import { getGateOpen } from "../lib/getGate";
import { bytes } from "../lib/format";
import { resolutionLabel } from "../lib/releaseName";
import { noProvidersMessage, noQueryMessage, noVersionsMessage, releaseQuery, type GetTarget } from "../lib/releaseQuery";
import { loadSettings, qualityName, useSettings } from "../lib/settings";
import { badReleases, isBlocked } from "../lib/badReleases";
import { sourcesStatus, sourcesVersionHeader, useSearchSources, type SourcesStatus } from "../lib/sourcesFile";
import { reasonMessage, userMessage } from "../lib/getReasons";
import { AlreadyAdded, displayPath, ensureNotAlreadyAdded, placeRelease, sendRelease, smartGet, type GetTargetForSend, type SeasonOffer } from "../lib/smartGet";
import { hashOf, isDone, isRunning, markFor, type MarkState } from "../lib/transfers";
import { catalogSeasonEpisodes, useToast } from "../state/hooks";
import { useKids } from "../state/kids";
import { useSession } from "../state/session";
import { useTransfers } from "../state/transfers";
import { DownloadMark } from "./DownloadMark";
import { CloseIcon } from "./Icons";
import { askToMakeRoom, NotEnoughSpace, roomOffer } from "./MakeRoom";
import { askSeasonQuestion } from "./SeasonQuestion";
import "../styles/versions.css";

export type { GetTarget } from "../lib/releaseQuery";

/** Sources look movies up by IMDb id where they can; callers that only have the TMDB item (Home's hero) get it here,
 * once per movie. */
const imdbIDs = new Map<number, Promise<string | undefined>>();
async function withIMDbID(target: GetTarget): Promise<GetTarget> {
  const { item } = target;
  if (target.imdbID || target.text || item.kind !== "movie" || !item.tmdbID || !hasTMDB) return target;
  if (!imdbIDs.has(item.tmdbID)) imdbIDs.set(item.tmdbID, tmdb.detail("movie", item.tmdbID).then((d) => d.imdbID, () => undefined));
  return { ...target, imdbID: await imdbIDs.get(item.tmdbID) };
}

/** What a reason names: "S02E05", "Season 2", the title (or the typed text). */
const whatFor = (t: GetTarget) =>
  t.text ? t.text : t.episode !== undefined && t.season !== undefined ? `S${String(t.season).padStart(2, "0")}E${String(t.episode).padStart(2, "0")}` : t.season !== undefined ? `Season ${t.season}` : t.item.title;

/** What a send records: a season pack sent for an episode keeps the episode's target. */
const forSend = ({ item, season, episode }: GetTarget): GetTargetForSend =>
  ({ tmdbID: item.tmdbID, kind: item.kind, title: item.title, season, episode, posterPath: item.posterPath, backdropPath: item.backdropPath });

const label = (t: GetTarget) => (t.episode !== undefined ? `S${t.season} E${t.episode}` : t.season !== undefined ? `Season ${t.season}` : t.item.title);

/** A finished search, with the query it ran (for the "no versions" explanation) and how many sources it asked. */
type SearchResult = ReleaseSnapshot & { query: ReleaseQuery; asked: number };

/** How file lists of the file's sources are read. */
const readerFor = (status: SourcesStatus, fetcher: RecipeFetcher) => fileListReader(status.state === "loaded" ? status.file : undefined, fetcher);

/** What the Versions list needs from the page that opened it. */
interface VersionsDeps {
  search: (target: GetTarget, onUpdate: (s: ReleaseSnapshot) => void, signal: AbortSignal) => Promise<SearchResult>;
  send: (target: GetTarget, release: Release) => Promise<void>;
  openSettings: (page: string) => void;
}

/** Whether Get can work now, for pages that only show or hide Get (no search machinery). */
export function useGetGate(): { canGet: boolean } {
  const { putio, putioToken } = useSession();
  const settings = useSettings();
  const status = useSearchSources();
  const kids = useKids().active;
  const fetcher = useMemo(() => proxyFetcher(() => putioToken, sourcesVersionHeader), [putioToken]);
  return { canGet: getGateOpen({ putio: Boolean(putio), kids, providers: enabledProviders(settings, status, fetcher).length }) };
}

/** Get & Watch: searches every source in search-sources.json that's turned on in Settings, then either sends the
 * release Smart Get picks to put.io or, with one-tap Get off, opens Versions. */
export function useGetAndWatch() {
  const { putio, putioToken } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const settings = useSettings();
  const status = useSearchSources();
  const [busy, setBusy] = useState(false);
  // No Get, Versions or sends while the gate is closed (lib/getGate.ts: a Kids profile is one way); the pages hide the buttons.
  const kids = useKids().active;
  // Every search source request goes through the app's proxy with the put.io token and the file's version.
  const fetcher = useMemo(() => proxyFetcher(() => putioToken, sourcesVersionHeader), [putioToken]);
  const canGet = getGateOpen({ putio: Boolean(putio), kids, providers: enabledProviders(settings, status, fetcher).length });

  async function search(target: GetTarget, options: { onUpdate?: (s: ReleaseSnapshot) => void; signal?: AbortSignal } = {}): Promise<SearchResult> {
    const current = sourcesStatus();
    const providers = enabledProviders(loadSettings(), current, fetcher);
    if (!providers.length) throw new Error(noProvidersMessage(current));
    const query = releaseQuery(await withIMDbID(target));
    if (!query) throw new Error(noQueryMessage(target));
    const snapshot = await searchReleases(query, providers, {
      ...options, fileLists: readerFor(current, fetcher), sourceName: (id) => sourceName(current, id),
    });
    return { ...snapshot, query, asked: providers.length };
  }

  /** Every release found; throws only when nothing was found because every source failed. */
  async function releases(target: GetTarget): Promise<Release[]> {
    const snapshot = await search(target);
    if (!snapshot.releases.length && snapshot.failures.length) throw new Error(snapshot.failures.map((f) => f.message).join(" "));
    return snapshot.releases;
  }

  /** Sends one release, first asking to make room when it doesn't fit (nothing is deleted without asking, and never
   * for a version put.io already has). Throws NotEnoughSpace when the user declines. `note` is what the make-room
   * flow says, when it ran. */
  async function place(target: GetTarget, release: Release): Promise<{ transfer: PutioTransfer; note?: string }> {
    if (!putio) throw new Error("Sign in to put.io first.");
    const { item, season, episode } = target;
    // Already running on put.io (another device): now followed here, so the marks show it too.
    const refreshOnAlready = (error: unknown) => { if (error instanceof AlreadyAdded) void queryClient.invalidateQueries({ queryKey: ["transfers"] }); throw error; };
    return placeRelease({
      roomOffer: () => roomOffer(putio, release.sizeBytes, { title: item.title, kind: item.kind, tmdbID: target.text ? 0 : item.tmdbID, season, episode }).catch(() => undefined),
      checkAlreadyAdded: () => ensureNotAlreadyAdded(putio, release, forSend(target)).catch(refreshOnAlready),
      askToMakeRoom: (offer, run) => askToMakeRoom(offer, putio, run),
      // Sent: the transfer watcher reads put.io now (and every 5 s while it runs), so the marks show it.
      send: () => sendRelease(putio, release, forSend(target)).then((t) => { void queryClient.invalidateQueries({ queryKey: ["transfers"] }); return t; }, refreshOnAlready),
      declined: (offer) => new NotEnoughSpace(offer.title),
    });
  }

  const sentMessage = (target: GetTarget, release: Release) => {
    const where = target.text ? "" : ` → ${displayPath(loadSettings(), target.item.kind, target.item.title, target.season)}`;
    // A season pack sent for one episode.
    const what = target.episode !== undefined && release.parsed.episode === undefined ? `Season ${target.season}` : label(target);
    return `Sending ${what} to put.io (${resolutionLabel(release.parsed.resolution) || "unknown quality"})${where}`;
  };

  /** Versions' send: toasts the result or put.io's own words, and rethrows so the row can try again. */
  async function send(target: GetTarget, release: Release) {
    if (!putio || kids) return;
    try {
      const { note } = await place(target, release);
      toast(note ?? sentMessage(target, release));
    } catch (error) {
      if (!(error instanceof NotEnoughSpace)) toast(userMessage(error));
      throw error;
    }
  }

  const deps: VersionsDeps = {
    search: (target, onUpdate, signal) => search(target, { onUpdate, signal }),
    send,
    openSettings: (page) => navigate(`/settings?page=${page}`),
  };

  async function getBest(target: GetTarget) {
    if (kids) return;
    const current = loadSettings();
    if (!current.oneTapGet) { openVersions(target, deps); return; }
    if (!enabledProviders(current, sourcesStatus(), fetcher).length) { toast(noProvidersMessage(sourcesStatus())); return; }
    setBusy(true);
    try {
      const blocked = badReleases();
      const reader = readerFor(sourcesStatus(), fetcher);
      let declined = false;
      let note: string | undefined;
      const result = await smartGet(target, {
        search: (t) => search(t),
        sourceName: (id) => sourceName(sourcesStatus(), id),
        rule: current.smartGet,
        seasonEpisodes: () => (target.season !== undefined ? catalogSeasonEpisodes(target.item.tmdbID, target.season) : Promise.resolve(undefined)),
        check: async (r) => (isBlocked(r, blocked) ? { kind: "knownBad" } : fileRejection(r, reader)),
        send: async (release) => {
          try {
            const placed = await place(target, release);
            note = placed.note;
            return placed.transfer;
          } catch (error) {
            if (error instanceof NotEnoughSpace) declined = true;
            throw error;
          }
        },
      });
      if (result.kind === "sent") toast(note ?? sentMessage(target, result.release));
      else if (result.kind === "failed") { if (!declined) toast(result.message); }
      else if (result.kind === "seasonOffer") await askAboutSeason(target, result.offer);
      else {
        toast(reasonMessage(result.reason, whatFor(target), { limitGB: current.smartGet.maxSizeGB, seasonChecked: result.seasonChecked }));
        openVersions(target, deps);
      }
    } finally {
      setBusy(false);
    }
  }

  /** Nothing was sent: asks (Get stays busy meanwhile). Either download uses the episode's target, so the episode
   * plays once it's in. */
  async function askAboutSeason(target: GetTarget, offer: SeasonOffer) {
    const answer = await askSeasonQuestion(offer, target.item.title);
    const release = answer === "season" ? offer.pack : answer === "episode" ? offer.episode : undefined;
    if (answer === "choose") openVersions(target, deps);
    else if (release) await send(target, release).catch(() => {});
  }

  return { busy, getBest, releases, search, send, canGet, deps };
}

/** Versions opened by Get & Watch (one-tap Get off). The pages own their own Versions state, so this one gets a
 * small root of its own; it still talks to the page through `deps` (put.io, toasts, navigation). */
function openVersions(target: GetTarget, deps: VersionsDeps) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const root = createRoot(element);
  const close = () => { root.unmount(); element.remove(); };
  root.render(<StrictMode><VersionsPanel target={target} deps={deps} onClose={close} /></StrictMode>);
}

/** Every version the sources find, each one click to put.io. */
export function VersionsDialog({ target, onClose }: { target: GetTarget; onClose: () => void }) {
  const { deps } = useGetAndWatch();
  if (useKids().active) return null;
  return <VersionsPanel target={target} deps={deps} onClose={onClose} />;
}

const sorts: { id: ReleaseSort; name: string }[] = [{ id: "seeders", name: "Most seeders" }, { id: "quality", name: "Best quality" }, { id: "size", name: "Largest" }];

function VersionsPanel({ target, deps, onClose }: { target: GetTarget; deps: VersionsDeps; onClose: () => void }) {
  const settings = useSettings();
  const sources = useSearchSources();
  const [snapshot, setSnapshot] = useState<ReleaseSnapshot>({ releases: [], failures: [], pending: [] });
  // An episode's season is searched alongside: its packs go under Whole season, and send for the episode.
  const forEpisode = !target.text && target.season !== undefined && target.episode !== undefined;
  const [packs, setPacks] = useState<Release[]>([]);
  const [packsDone, setPacksDone] = useState(!forEpisode);
  // Known once the search ends (a movie's IMDb id may be looked up first).
  const [query, setQuery] = useState<ReleaseQuery>();
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string>();
  const [resolution, setResolution] = useState<number | null>(settings.defaultResolution);
  const [sort, setSort] = useState<ReleaseSort>("seeders");
  const [sending, setSending] = useState<string>();
  const closeButton = useRef<HTMLButtonElement>(null);
  // A version put.io already has (by hash): finished gets the check, downloading the clock.
  const { byHash, stalled } = useTransfers();
  const markOf = (r: Release): MarkState | undefined => {
    const hash = normalizeHash(r.infoHash) ?? hashOf(r.link);
    const t = hash ? byHash.get(hash) : undefined;
    return t && (isDone(t) || isRunning(t)) ? markFor(t, stalled.has(t.id)) : undefined;
  };

  useEffect(() => {
    const controller = new AbortController();
    deps.search(target, (s) => { setStarted(true); setSnapshot(s); }, controller.signal)
      .then((result) => setQuery(result.query))
      .catch((e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Search failed."); });
    if (forEpisode) {
      deps.search({ ...target, episode: undefined }, (s) => setPacks(s.releases), controller.signal)
        .then((result) => setPacks(result.releases), () => {})
        .finally(() => { if (!controller.signal.aborted) setPacksDone(true); });
    }
    return () => controller.abort();
    // One search per opened dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const everything = useMemo(() => [...snapshot.releases, ...packs], [snapshot.releases, packs]);
  const resolutions = useMemo(() => {
    const found = new Set<number>(everything.map((r) => r.parsed.resolution).filter((r) => r > 0));
    if (resolution !== null) found.add(resolution);
    return [...found].sort((a, b) => b - a);
  }, [everything, resolution]);
  const count = (r: number) => everything.filter((x) => x.parsed.resolution === r).length;
  const shown = (list: Release[]) => sortReleases(resolution === null ? list : list.filter((r) => r.parsed.resolution === resolution), sort);
  const rows = shown(snapshot.releases);
  const packRows = shown(packs);

  const searching = !error && (!started || snapshot.pending.length > 0 || Boolean(snapshot.checkingFiles));
  const allFailed = !searching && !everything.length && snapshot.failures.length > 0;
  // "No versions" only once both the episode and its season came back empty.
  const nothing = !searching && packsDone && !error && !allFailed && !everything.length;
  const heading = target.text ? `“${target.text}”` : target.episode !== undefined ? `${target.item.title} · S${target.season} E${target.episode}` : target.season !== undefined ? `${target.item.title} · Season ${target.season}` : target.item.title;

  async function get(release: Release) {
    setSending(releaseKey(release));
    try {
      await deps.send(target, release);
      onClose();
    } catch {
      setSending(undefined);
    }
  }

  const row = (r: Release) => {
    const key = releaseKey(r);
    const mark = markOf(r);
    return (
      <li key={key}>
        <div className="version-main">
          <div className="version-tags">
            {resolutionLabel(r.parsed.resolution) && <span className="tag tag-strong">{resolutionLabel(r.parsed.resolution)}</span>}
            {r.parsed.source && <span className="tag">{r.parsed.source}</span>}
            {r.parsed.codec && <span className="tag">{r.parsed.codec}</span>}
            {r.parsed.hdr.map((h) => <span key={h} className="tag">{h}</span>)}
            {r.parsed.audio && <span className="tag">{r.parsed.audio}</span>}
          </div>
          <div className="version-name">{r.name}</div>
          <div className="version-meta small">
            {r.sizeBytes !== undefined && <span>{bytes(r.sizeBytes)}</span>}
            {r.seeders !== undefined && <span className={r.seeders > 0 ? "version-seeders" : "version-dead"}>{r.seeders} seeders</span>}
            {r.sources.map((s) => <span key={s} className="version-source">{s}</span>)}
          </div>
        </div>
        {mark?.kind === "ready" && <span className="in-putio small"><DownloadMark state={mark} /><span aria-hidden="true">In put.io</span></span>}
        {mark?.kind === "downloading" && <DownloadMark state={mark} withText />}
        <button type="button" className="pill pill-primary pill-small" disabled={sending !== undefined} aria-label={`Get ${r.name}`} onClick={() => void get(r)}>
          {sending === key ? "Sending…" : "Get"}
        </button>
      </li>
    );
  };

  const settingsLink = (page: string, text: string) => (
    <a href={`/settings?page=${page}`} onClick={(e) => { e.preventDefault(); onClose(); deps.openSettings(page); }}>{text}</a>
  );

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div className="dialog versions-dialog" role="dialog" aria-modal="true" aria-label={`Versions of ${heading}`} onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <div className="eyebrow">CHOOSE A VERSION</div>
            <h2>{heading}</h2>
          </div>
          <button ref={closeButton} type="button" className="icon-button" aria-label="Close" onClick={onClose}><CloseIcon /></button>
        </div>

        <div className="versions-controls">
          <div className="chips versions-chips" role="group" aria-label="Quality">
            <button type="button" className="chip" aria-pressed={resolution === null} onClick={() => setResolution(null)}>All{everything.length ? ` · ${everything.length}` : ""}</button>
            {resolutions.map((r) => (
              <button key={r} type="button" className="chip" aria-pressed={resolution === r} onClick={() => setResolution(r)}>{qualityName(r)} · {count(r)}</button>
            ))}
          </div>
          <label className="versions-sort">
            <span className="visually-hidden">Sort versions</span>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value as ReleaseSort)}>
              {sorts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>

        <div className="versions-status muted small" role="status" aria-live="polite">
          {searching && <span>{snapshot.checkingFiles ? "Checking files…" : `Searching ${snapshot.pending.length ? snapshot.pending.map((id) => sourceName(sources, id)).join(", ") : "every source"}…`}</span>}
          {!searching && !error && !packsDone && <span>Searching for the whole season… </span>}
          {!searching && (snapshot.hidden ?? 0) > 0 && <span>{snapshot.hidden === 1 ? "1 version that looks fake is hidden." : `${snapshot.hidden} versions that look fake are hidden.`} </span>}
          {!searching && snapshot.failures.length > 0 && !allFailed && <span>{snapshot.failures.map((f) => f.message).join(" ")}</span>}
        </div>

        {error && <p className="error-text">{error} {settingsLink("sources", "Open Settings")}</p>}
        {allFailed && <p className="error-text">{snapshot.failures.map((f) => f.message).join(" ")} {settingsLink("sources", "Check sources")}</p>}
        {nothing && <p className="muted">{noVersionsMessage(query)}</p>}
        {!searching && resolution !== null && everything.length > 0 && !rows.length && !packRows.length && (
          <p className="muted">None in {qualityName(resolution)} yet. <button type="button" className="link-button" onClick={() => setResolution(null)}>Show all</button></p>
        )}

        <ul className="versions">{rows.map(row)}</ul>
        {packRows.length > 0 && (
          <>
            <h3 className="versions-section">Whole season</h3>
            <ul className="versions" aria-label={`Whole season ${target.season}`}>{packRows.map(row)}</ul>
          </>
        )}
      </div>
    </div>
  );
}
