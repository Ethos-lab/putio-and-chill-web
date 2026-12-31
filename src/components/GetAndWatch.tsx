import { useQueryClient } from "@tanstack/react-query";
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { useNavigate } from "react-router-dom";
import { enabledProviders, searchReleases, sourceName, type ReleaseSnapshot } from "../api/sources";
import { fileListReader, fileRejection } from "../api/sources/fileLists";
import { proxyFetcher, type RecipeFetcher } from "../api/sources/recipes/fetcher";
import type { Release } from "../api/sources/types";
import type { PutioTransfer } from "../api/putio";
import { hasTMDB, tmdb } from "../api/tmdb";
import { getGateOpen } from "../lib/getGate";
import { resolutionLabel } from "../lib/releaseName";
import { noProvidersMessage, noQueryMessage, releaseQuery, type GetTarget } from "../lib/releaseQuery";
import { loadSettings, useSettings } from "../lib/settings";
import { badReleases, isBlocked } from "../lib/badReleases";
import { sourcesStatus, sourcesVersionHeader, useSearchSources, type SourcesStatus } from "../lib/sourcesFile";
import { reasonMessage, userMessage } from "../lib/getReasons";
import { AlreadyAdded, displayPath, ensureNotAlreadyAdded, placeRelease, sendRelease, smartGet, type GetTargetForSend, type SeasonOffer } from "../lib/smartGet";
import { catalogSeasonEpisodes, useToast } from "../state/hooks";
import { useKids } from "../state/kids";
import { useSession } from "../state/session";
import { makeRoomFor, NotEnoughSpace, roomOffer } from "./MakeRoom";
import { askSeasonQuestion } from "./SeasonQuestion";
import { VersionsPanel, type SearchResult, type VersionsDeps } from "./Versions";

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

/** How file lists of the file's sources are read. */
const readerFor = (status: SourcesStatus, fetcher: RecipeFetcher) => fileListReader(status.state === "loaded" ? status.file : undefined, fetcher);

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

  /** Sends one release, first making room when it doesn't fit (asking, unless Settings says not to; never for a
   * version put.io already has). Throws NotEnoughSpace when the user declines. `note` is what the make-room
   * flow says, when it ran. */
  async function place(target: GetTarget, release: Release): Promise<{ transfer: PutioTransfer; note?: string }> {
    if (!putio) throw new Error("Sign in to put.io first.");
    const { item, season, episode } = target;
    // Already running on put.io (another device): now followed here, so the marks show it too.
    const refreshOnAlready = (error: unknown) => { if (error instanceof AlreadyAdded) void queryClient.invalidateQueries({ queryKey: ["transfers"] }); throw error; };
    const readOffer = () => roomOffer(putio, release.sizeBytes, { title: item.title, kind: item.kind, tmdbID: target.text ? 0 : item.tmdbID, season, episode }).catch(() => undefined);
    return placeRelease({
      roomOffer: readOffer,
      checkAlreadyAdded: () => ensureNotAlreadyAdded(putio, release, forSend(target)).catch(refreshOnAlready),
      makeRoom: (offer, run) => makeRoomFor(offer, putio, readOffer, run),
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

/** Every version the sources find (components/Versions.tsx). */
export function VersionsDialog({ target, onClose }: { target: GetTarget; onClose: () => void }) {
  const { deps } = useGetAndWatch();
  if (useKids().active) return null;
  return <VersionsPanel target={target} deps={deps} onClose={onClose} />;
}
