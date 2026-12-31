import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { releaseKey, sortReleases, sourceName, type ReleaseSnapshot, type ReleaseSort } from "../api/sources";
import { normalizeHash } from "../api/sources/magnet";
import type { Release, ReleaseQuery } from "../api/sources/types";
import { bytes } from "../lib/format";
import { issueBadge, issueExplanation, type QualityIssue } from "../lib/releaseQuality";
import { noVersionsMessage, releaseQuery, type GetTarget } from "../lib/releaseQuery";
import { qualityName, useSettings } from "../lib/settings";
import { packRule, pickRelease } from "../lib/smartGet";
import { useSearchSources } from "../lib/sourcesFile";
import { hashOf, isDone, isRunning, markFor, type MarkState } from "../lib/transfers";
import { andHigher, inResolutions, resolutionsIn, toggleResolution } from "../lib/versionFilter";
import { poorLast, seedersLevel, SHOWN_AT_FIRST, shownVersions, versionGroups, versionText, type VersionText } from "../lib/versionText";
import { useTransfers } from "../state/transfers";
import { DownloadMark } from "./DownloadMark";
import { ChevronDown, CloseIcon, SparkIcon } from "./Icons";
import "../styles/versions.css";

/** A finished search, with the query it ran (for the "no versions" explanation) and how many sources it asked. */
export type SearchResult = ReleaseSnapshot & { query: ReleaseQuery; asked: number };

/** What the Versions list needs from the page that opened it. */
export interface VersionsDeps {
  search: (target: GetTarget, onUpdate: (s: ReleaseSnapshot) => void, signal: AbortSignal) => Promise<SearchResult>;
  send: (target: GetTarget, release: Release) => Promise<void>;
  openSettings: (page: string) => void;
}

const sorts: { id: ReleaseSort; name: string }[] = [{ id: "seeders", name: "Most Seeders" }, { id: "largest", name: "Largest First" }, { id: "smallest", name: "Smallest First" }];
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const nothingFound: ReleaseSnapshot = { releases: [], failures: [], pending: [] };

/** Every version the sources find: the one Get & Watch would take on top, the rest by resolution in plain words, a few
 * of each at first. A click opens a version: its file name, where it was found and Get. */
export function VersionsPanel({ target, deps, onClose }: { target: GetTarget; deps: VersionsDeps; onClose: () => void }) {
  const settings = useSettings();
  const sources = useSearchSources();
  const [snapshot, setSnapshot] = useState<ReleaseSnapshot>(nothingFound);
  // An episode's season is searched alongside: its packs go under Whole Season, and send for the episode.
  const forEpisode = !target.text && target.season !== undefined && target.episode !== undefined;
  const [packs, setPacks] = useState<Release[]>([]);
  const [packsDone, setPacksDone] = useState(!forEpisode);
  // Known once the search ends (a movie's IMDb id may be looked up first).
  const [searched, setSearched] = useState<ReleaseQuery>();
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  // The resolutions listed; empty = all of them.
  const [picked, setPicked] = useState(() => andHigher(settings.defaultResolution));
  const [sort, setSort] = useState<ReleaseSort>("seeders");
  const [openKey, setOpenKey] = useState<string>();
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
    setSnapshot(nothingFound); setPacks([]); setPacksDone(!forEpisode); setStarted(false); setError(undefined);
    deps.search(target, (s) => { setStarted(true); setSnapshot(s); }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setSearched(result.query); })
      .catch((e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Search failed."); });
    if (forEpisode) {
      deps.search({ ...target, episode: undefined }, (s) => setPacks(s.releases), controller.signal)
        .then((result) => { if (!controller.signal.aborted) setPacks(result.releases); }, () => {})
        .finally(() => { if (!controller.signal.aborted) setPacksDone(true); });
    }
    return () => controller.abort();
    // One search per opened dialog, and one for each Try Again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const everything = useMemo(() => [...snapshot.releases, ...packs], [snapshot.releases, packs]);
  const resolutions = useMemo(() => resolutionsIn(everything), [everything]);
  const rows = useMemo(() => sortReleases(inResolutions(snapshot.releases, picked), sort), [snapshot.releases, picked, sort]);
  const packRows = useMemo(() => poorLast(sortReleases(inResolutions(packs, picked), sort)), [packs, picked, sort]);

  const answering = !error && (!started || snapshot.pending.length > 0 || Boolean(snapshot.checkingFiles));
  const searching = answering || (!error && !packsDone);
  const allFailed = !searching && !everything.length && snapshot.failures.length > 0;
  // "No versions" only once both the episode and its season came back empty.
  const nothing = !searching && !error && !allFailed && !everything.length;

  // Words can find any title, so none of them is "the" one.
  const recommends = !target.text;
  const rule = target.season !== undefined && target.episode === undefined ? packRule(settings.smartGet, undefined) : settings.smartGet;
  // The version Get & Watch would take, once every source has answered; none when it's in put.io already.
  const best = recommends && !searching && !error ? pickRelease(snapshot.releases, rule) : undefined;
  const recommended = best && markOf(best)?.kind !== "ready" ? best : undefined;
  const groups = useMemo(() => versionGroups(rows.filter((r) => r !== recommended)), [rows, recommended]);

  const query = releaseQuery(target);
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
  const getButton = (r: Release, text: string) => (
    <button type="button" className="pill pill-primary version-get" disabled={sending !== undefined} aria-label={`${text}: ${r.name}`} onClick={() => void get(r)}>
      {sending === releaseKey(r) ? "Sending…" : text}
    </button>
  );

  const list = (id: string, title: string, releases: Release[], forQuery: ReleaseQuery | undefined, showsResolution: boolean) => (
    <VersionSection key={id} title={title} releases={releases} row={(r) => {
      const key = releaseKey(r);
      const mark = markOf(r);
      return (
        <VersionRow key={key} release={r} text={versionText(r, forQuery, showsResolution)} mark={mark} isOpen={openKey === key}
          sourceNames={r.sources.map((s) => sourceName(sources, s))} onToggle={() => setOpenKey(openKey === key ? undefined : key)}>
          {mark?.kind === "downloading" ? <DownloadMark state={mark} withText /> : getButton(r, mark ? "Get Again" : "Get This Version")}
        </VersionRow>
      );
    }} />
  );

  const settingsLink = (page: string, text: string) => (
    <a href={`/settings?page=${page}`} onClick={(e) => { e.preventDefault(); onClose(); deps.openSettings(page); }}>{text}</a>
  );
  const tryAgain = <button type="button" className="link-button" onClick={() => setAttempt(attempt + 1)}>Try Again</button>;
  const waiting = snapshot.pending.length;
  const recommendedMark = recommended && markOf(recommended);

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

        {recommended && (
          <section className="version-best" aria-label="Recommended">
            <h3 className="version-best-title small"><SparkIcon size={15} />Recommended</h3>
            <div className="version-summary"><VersionSummary release={recommended} text={versionText(recommended, query, true)} /></div>
            {recommendedMark ? <DownloadMark state={recommendedMark} withText /> : getButton(recommended, "Get This Version")}
          </section>
        )}
        <div role="status" aria-live="polite">
          {searching && (
            <div className="version-searching">
              <span className="version-spinner" aria-hidden="true" />
              <div>
                <div className="strong">{recommends ? "Finding the best version…" : "Searching…"}</div>
                <div className="muted small">{snapshot.checkingFiles ? "Checking files" : waiting ? `Waiting for ${waiting} ${waiting === 1 ? "source" : "sources"}` : started ? "Almost done" : "Asking your sources"}</div>
              </div>
            </div>
          )}
        </div>

        {everything.length > 0 && (
          <div className="versions-controls">
            {(resolutions.length > 1 || picked.size > 0) && (
              <div className="chips versions-chips" role="group" aria-label="Resolutions shown">
                <button type="button" className="chip" aria-pressed={picked.size === 0} onClick={() => setPicked(new Set())}>All</button>
                {resolutions.map((r) => (
                  <button key={r} type="button" className="chip" aria-pressed={picked.has(r)} onClick={() => setPicked(toggleResolution(picked, r, resolutions))}>{qualityName(r)}</button>
                ))}
              </div>
            )}
            <label className="versions-sort">
              <span className="visually-hidden">Sort versions</span>
              <select className="select" value={sort} onChange={(e) => setSort(e.target.value as ReleaseSort)}>
                {sorts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </div>
        )}

        {groups.map((g) => list(g.id, g.title, g.releases, query, g.isPoor))}
        {packRows.length > 0 && list("season", `Whole Season ${target.season}`, packRows, releaseQuery({ ...target, episode: undefined }), true)}

        {error && <p className="error-text">{error} {settingsLink("sources", "Open Settings")}</p>}
        {allFailed && <p className="error-text">{snapshot.failures.map((f) => f.message).join(" ")} {tryAgain} {settingsLink("sources", "Check sources")}</p>}
        {nothing && <p className="muted">{noVersionsMessage(searched)} {tryAgain}</p>}
        {!searching && picked.size > 0 && everything.length > 0 && !rows.length && !packRows.length && (
          <p className="muted">Nothing in these resolutions, {everything.length} in others. <button type="button" className="link-button" onClick={() => setPicked(new Set())}>Show all</button></p>
        )}
        {!searching && !allFailed && ((snapshot.hidden ?? 0) > 0 || snapshot.failures.length > 0) && (
          <div className="versions-ending muted small">
            {snapshot.failures.length > 0 && <div>{snapshot.failures.map((f) => f.message).join(" ")} {!nothing && tryAgain}</div>}
            {(snapshot.hidden ?? 0) > 0 && <div>{snapshot.hidden === 1 ? "1 version that looks fake is hidden." : `${snapshot.hidden} versions that look fake are hidden.`}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

/** A titled block of versions, only its first few until Show More. */
function VersionSection({ title, releases, row }: { title: string; releases: Release[]; row: (r: Release) => React.ReactNode }) {
  const [isWhole, setIsWhole] = useState(false);
  const element = useRef<HTMLElement>(null);
  const shown = shownVersions(releases, isWhole);
  const more = releases.length - shown.length;
  function showAll() {
    flushSync(() => setIsWhole(true));
    // The button is gone: the keyboard goes on with the first version it brought.
    element.current?.querySelectorAll<HTMLElement>(".version-row")[SHOWN_AT_FIRST]?.focus();
  }
  return (
    <section ref={element} className="version-section" aria-label={title}>
      <h3>{title}</h3>
      <div className="version-panel">
        <ul className="versions">{shown.map(row)}</ul>
        {more > 0 && <button type="button" className="version-more" aria-label={`Show ${more} more, ${title}`} onClick={showAll}>Show {more} More</button>}
      </div>
    </section>
  );
}

/** What the version is on the left, its size and seeders on the right. */
function VersionSummary({ release, text }: { release: Release; text: VersionText }) {
  const { seeders, sizeBytes } = release;
  return (
    <>
      <span className="version-main">
        <span className="version-headline">{text.headline}</span>
        {text.detail && <span className="version-detail small">{text.detail}</span>}
        {text.issues.length > 0 && <span className="version-issues">{text.issues.map((i) => <IssueBadge key={i} issue={i} />)}</span>}
      </span>
      <span className="version-facts">
        <span>{bytes(sizeBytes)}</span>
        <span className={`version-seeders small level-${seedersLevel(seeders)}`}>
          <span aria-hidden="true">{seeders === undefined ? "?" : compact.format(seeders)}</span>
          <span className="visually-hidden">{seeders === undefined ? "Seeders unknown" : `${seeders} seeders`}</span>
        </span>
      </span>
    </>
  );
}

const IssueBadge = ({ issue }: { issue: QualityIssue }) => <span className={`version-issue issue-${issue}`}>{issueBadge[issue]}</span>;

/** One version. A click opens it: the file's name, where it was found, and (`children`) the button that gets it. */
function VersionRow({ release, text, mark, isOpen, sourceNames, onToggle, children }: {
  release: Release; text: VersionText; mark: MarkState | undefined; isOpen: boolean; sourceNames: string[]; onToggle: () => void; children: React.ReactNode;
}) {
  const item = useRef<HTMLLIElement>(null);
  // An opened version's Get button is on screen.
  useEffect(() => { if (isOpen) item.current?.scrollIntoView({ block: "nearest" }); }, [isOpen]);
  return (
    <li ref={item} className={isOpen ? "version-open" : undefined}>
      <button type="button" className="version-row version-summary" aria-expanded={isOpen} onClick={onToggle}>
        <VersionSummary release={release} text={text} />
        {mark ? <DownloadMark state={mark} size={17} /> : <ChevronDown size={14} className="version-chevron" />}
      </button>
      {isOpen && (
        <div className="version-more-info">
          {text.issues.map((i) => <div key={i} className={`small strong issue-text-${i}`}>{issueExplanation[i]}</div>)}
          <div className="version-name">{release.name}</div>
          <div className="muted small">Found on {new Intl.ListFormat("en").format(sourceNames)}</div>
          {children}
        </div>
      )}
    </li>
  );
}
