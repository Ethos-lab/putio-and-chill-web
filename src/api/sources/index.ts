/** Every search source at once (port of the iPhone app's ReleaseAggregator): the recipes in the user's
 * search-sources.json that are turned on in Settings are asked in parallel, each with 12 seconds to answer; the same
 * release from several sources becomes one row. Releases that look fake never come out of it: names and sizes are
 * checked as they arrive (lib/releaseSafety), releases downloaded before and found fake are dropped, and once every
 * source has answered the file lists of the top releases are read (fileLists) before the search counts as finished. */
import { badReleases, isBlocked } from "../../lib/badReleases";
import { describeRejection, releaseRejection, type ReleaseRejection } from "../../lib/releaseSafety";
import { isSourceOn, type AppSettings } from "../../lib/settings";
import type { SourcesStatus } from "../../lib/sourcesFile";
import { fileListCandidates, fileRejections, type FileListReader } from "./fileLists";
import type { RecipeFetcher } from "./recipes/fetcher";
import { providersFromFile } from "./recipes/recipeProvider";
import { anySignal, releaseKey, SourceError, type Release, type ReleaseQuery, type SourceID, type SourceProvider } from "./types";

export type { Release, ReleaseQuery, SourceID, SourceProvider } from "./types";
export { releaseKey } from "./types";

export const NO_SOURCES_MESSAGE = "No search sources are set up. Add search-sources.json to your put.io.";

/** The sources to ask: the file's recipes that are on, in the file's order. None until a file is read. */
export function enabledProviders(settings: Pick<AppSettings, "sources">, status: SourcesStatus, fetcher: RecipeFetcher): SourceProvider[] {
  if (status.state !== "loaded") return [];
  return providersFromFile(status.file, fetcher).filter((p) => isSourceOn(settings, p.id));
}

/** Whether the user has any search sources at all (on or off). */
export const hasSources = (status: SourcesStatus) => status.state === "loaded" && status.file.sources.length > 0;

/** A source's name: its recipe's, else its id. */
export function sourceName(status: SourcesStatus, id: string): string {
  return (status.state === "loaded" ? status.file.sources.find((s) => s.id === id)?.name : undefined) ?? id;
}

/** Each source's error from the last search that asked it (none when it answered), for Settings. Kept for the
 * session only. */
const lastSourceErrors = new Map<SourceID, string>();

export const lastSourceError = (id: SourceID): string | undefined => lastSourceErrors.get(id);

export interface SourceFailure { source: SourceID; message: string }

export interface ReleaseSnapshot {
  releases: Release[];
  failures: SourceFailure[];
  /** Sources still searching. */
  pending: SourceID[];
  /** Every source answered and the file lists of the top releases are being read. */
  checkingFiles?: boolean;
  /** How many releases were left out because they look fake. */
  hidden?: number;
}

/** What was asked for, in words: its own words don't count as fake wording ("Crack" (2024)). */
const askedTitle = (query: ReleaseQuery) => (query.kind === "text" ? query.text : query.title);

function logRejection(name: string, reason: ReleaseRejection) {
  if (import.meta.env.DEV) console.debug(`[release-safety] hid ${name}: ${describeRejection(reason)}`);
}

/** The rows that don't look fake by name or size and weren't found fake before. */
export function screenReleases(rows: Release[], query: ReleaseQuery, blocked: Set<string>): Release[] {
  return rows.filter((row) => {
    const reason: ReleaseRejection | undefined = isBlocked(row, blocked) ? { kind: "knownBad" } : releaseRejection(row.name, row.sizeBytes, row.parsed, askedTitle(query));
    if (reason) logRejection(row.name, reason);
    return !reason;
  });
}

/** Adds `incoming` to `existing`, first-seen order. Duplicates keep the most seeders, every source tag, a size when
 * one of them knows it, and a magnet link over a plain link. */
export function mergeReleases(existing: Release[], incoming: Release[]): Release[] {
  const byKey = new Map<string, Release>();
  for (const row of [...existing, ...incoming]) {
    const key = releaseKey(row);
    const current = byKey.get(key);
    if (!current) { byKey.set(key, row); continue; }
    byKey.set(key, {
      ...current,
      sources: [...new Set([...current.sources, ...row.sources])],
      seeders: row.seeders === undefined ? current.seeders : Math.max(current.seeders ?? 0, row.seeders),
      sizeBytes: current.sizeBytes ?? row.sizeBytes,
      link: !current.link.startsWith("magnet:") && row.link.startsWith("magnet:") ? row.link : current.link,
      files: current.files ?? row.files,
      fileListURL: current.fileListURL ?? row.fileListURL,
    });
  }
  return [...byKey.values()];
}

export type ReleaseSort = "seeders" | "size" | "quality";

/** Most seeders (then quality), biggest, or best quality (then seeders); unknowns last. */
export function sortReleases(list: Release[], sort: ReleaseSort): Release[] {
  const seeds = (r: Release) => r.seeders ?? -1;
  const size = (r: Release) => r.sizeBytes ?? -1;
  return [...list].sort((a, b) => {
    switch (sort) {
      case "seeders": return seeds(b) - seeds(a) || b.parsed.resolution - a.parsed.resolution;
      case "size": return size(b) - size(a);
      case "quality": return b.parsed.resolution - a.parsed.resolution || seeds(b) - seeds(a);
    }
  });
}

const failureMessage = (name: string, error: unknown) => {
  if (error instanceof SourceError) return error.sentence ? `${name}: ${error.message}` : `${name} ${error.message}.`;
  if (error instanceof DOMException && error.name === "TimeoutError") return `${name} didn't answer in time.`;
  return error instanceof Error && error.message ? error.message : `${name} failed.`;
};

/** Asks every provider in parallel. `onUpdate` gets a snapshot after each one answers, so a list can fill in as
 * results arrive; the returned snapshot is the final one. */
export async function searchReleases(
  query: ReleaseQuery,
  providers: SourceProvider[],
  options: {
    timeoutMs?: number; signal?: AbortSignal; onUpdate?: (s: ReleaseSnapshot) => void;
    /** Lowercased info-hashes and links found fake before (default: the ones remembered in this browser). */
    blocked?: Set<string>;
    /** Read the top releases' file lists before finishing (default on). */
    checkFiles?: boolean;
    /** How file lists are fetched and read (default: only lists that came with a release). */
    fileLists?: FileListReader;
    /** A source's name for failure messages (default: its id). */
    sourceName?: (id: SourceID) => string;
  } = {},
): Promise<ReleaseSnapshot> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const blocked = options.blocked ?? badReleases();
  const name = options.sourceName ?? ((id: SourceID) => id);
  let snapshot: ReleaseSnapshot = { releases: [], failures: [], pending: providers.map((p) => p.id), hidden: 0 };
  options.onUpdate?.(snapshot);
  await Promise.all(providers.map(async (provider) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? anySignal([options.signal, timeout]) : timeout;
    let rows: Release[] = [];
    let failure: SourceFailure | undefined;
    try {
      rows = await provider.releases(query, signal);
    } catch (error) {
      failure = { source: provider.id, message: failureMessage(name(provider.id), timeout.aborted ? new DOMException("", "TimeoutError") : error) };
    }
    if (options.signal?.aborted) return;
    if (failure) lastSourceErrors.set(provider.id, failure.message);
    else lastSourceErrors.delete(provider.id);
    const kept = screenReleases(rows, query, blocked);
    const pending = snapshot.pending.filter((id) => id !== provider.id);
    snapshot = {
      releases: mergeReleases(snapshot.releases, kept),
      failures: failure ? [...snapshot.failures, failure] : snapshot.failures,
      pending,
      hidden: (snapshot.hidden ?? 0) + rows.length - kept.length,
      checkingFiles: pending.length === 0 && options.checkFiles !== false,
    };
    options.onUpdate?.(snapshot);
  }));
  if (!snapshot.checkingFiles || options.signal?.aborted) return snapshot;
  const rejected = await fileRejections(fileListCandidates(snapshot.releases), options.fileLists, options.signal);
  for (const r of snapshot.releases) { const reason = rejected.get(releaseKey(r)); if (reason) logRejection(r.name, reason); }
  snapshot = {
    ...snapshot,
    releases: snapshot.releases.filter((r) => !rejected.has(releaseKey(r))),
    hidden: (snapshot.hidden ?? 0) + rejected.size,
    checkingFiles: false,
  };
  if (!options.signal?.aborted) options.onUpdate?.(snapshot);
  return snapshot;
}
