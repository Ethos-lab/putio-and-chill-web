/** The library's media-server writes: a source's read put in place, a source removed, a server's watch state merged
 * (native's LibraryIndex refresh per source, `removeSource`, `noteSourceProgress`). Loaded only when a media server is
 * there (`library.sources()`), so the first page load doesn't carry it. */
import { allChoices, replaceChoices } from "../../components/player/subtitleChoices";
import { applyOverride, sourceKeyOf, type LibraryEntry, type LibraryIndex, type LibraryMatch, type SourceMatchDeps } from "../library";
import { overrideFor } from "../matchOverrides";
import { latest, putioRead } from "../positions";
import { keys, writeJSON } from "../storage";
import { sourceKeys } from "./sourceKeys";
import type { SourceItem, SourceKey, SourceLibrary, SourceProgress } from "./types";

export interface LibrarySources {
  /** One media server's read put in place. A complete read replaces that source's entries; an incomplete one keeps
   * those it didn't see. put.io's and other sources' entries are untouched. Every entry's native id is learned (one
   * write), then the server's watch state is merged (`noteSourceProgress`). */
  applySource(key: SourceKey, read: SourceLibrary, deps: SourceMatchDeps, readAt?: number): Promise<void>;
  /** Removes a media server (removed or hidden, or a Plex account removed with Remove Account; native's `removeSource`): its entries and its read go,
   * and with them the positions, watched marks, lengths, removed cards, Fix Match choices and subtitle choices of its
   * files. Every other source's stay; title marks and the watch log stay. */
  removeSource(key: SourceKey): void;
  /** Watch state a media server keeps itself (every client of it shares it), read at `readAt` (port of native's).
   * Against what's known here, the newer wins:
   * - a started position is as of the server's last play when it says, else of the read (undated on a source's first
   *   read); it counts like put.io's (a rewatch elsewhere un-marks a watched video, a peek doesn't);
   * - played with no position: watched elsewhere, as of the read. A video started here becomes watched; one never seen
   *   here just shows watched (`playedOnlyOnServer`), without an Up Next card;
   * - neither, after a position here: reset elsewhere, but only when the server played it after that position.
   * The server keeps one watch state for the account: the main profile's (another profile takes nothing). */
  noteSourceProgress(values: Map<number, SourceProgress>, readAt: number, firstRead: boolean): void;
}

type CachedMatch = Omit<LibraryMatch, "season" | "episode"> | null;

/** The library's own state these writes work on (its private members, by their names: renaming one there breaks the
 * build here). */
type Internals = {
  snapshot: LibraryIndex["snapshot"];
  matches: LibraryIndex["matches"];
  overrides: LibraryIndex["overrides"];
  durations: LibraryIndex["durations"];
  positions: LibraryIndex["positions"];
  watched: LibraryIndex["watched"];
  hiddenCards: LibraryIndex["hiddenCards"];
  generation: LibraryIndex["generation"];
  sourceRemovals: LibraryIndex["sourceRemovals"];
  sourcePlayed: LibraryIndex["sourcePlayed"];
  lookups: LibraryIndex["lookups"];
  dirty: LibraryIndex["dirty"];
  emit: LibraryIndex["emit"];
  batch: LibraryIndex["batch"];
  commit: LibraryIndex["commit"];
  takePosition: LibraryIndex["takePosition"];
  noteMark: LibraryIndex["noteMark"];
  titleKeyOf: LibraryIndex["titleKeyOf"];
  match: LibraryIndex["match"];
};

/** The writes, checkpointed now: a read applied through them after a sign-out (or after its source was removed) from
 * here on writes nothing. Fetch them before a server's network read starts, so a sign-out during it counts. */
export function librarySources(lib: LibraryIndex): LibrarySources {
  const a = lib as unknown as Internals;
  const generation = a.generation;
  const removals = new Map(a.sourceRemovals);
  const removedSince = (key: SourceKey) => generation !== a.generation || (removals.get(key) ?? 0) !== (a.sourceRemovals.get(key) ?? 0);

  /** A source's match for an item: a Fix Match choice, else TMDB's details for an id the server knows (native: never
   * matched by name then; a failed lookup is tried again on the next read), else by name, as put.io's files. */
  async function sourceMatch(item: SourceItem, deps: SourceMatchDeps): Promise<LibraryMatch | undefined> {
    const e = item.entry;
    const chosen = overrideFor(a.overrides, { id: e.id, name: e.name }, []);
    if (chosen) return applyOverride(chosen, e.name, e.folderName, e.grandparentName);
    const k = item.known;
    if (!k) return a.match(e.name, e.folderName, e.grandparentName, deps.search, deps.seasonCount);
    const key = `id|${k.kind}|${k.tmdbID}`;
    let cached: CachedMatch | undefined = a.matches[key];
    if (!cached) {
      // A show's episodes share one lookup.
      let lookup = a.lookups.get(key);
      if (!lookup) {
        lookup = deps.details(k.kind, k.tmdbID).then((d) => {
          if (!d) return undefined;
          const found: CachedMatch = { tmdbID: k.tmdbID, kind: k.kind, title: d.title, year: d.year, posterPath: d.posterPath, backdropPath: d.backdropPath, confidence: 1 };
          a.matches[key] = found;
          return found;
        }, () => undefined);
        const asked = lookup;
        a.lookups.set(key, asked);
        void asked.then((found) => { if (!found && a.lookups.get(key) === asked) a.lookups.delete(key); });
      }
      cached = (await lookup) ?? undefined;
    }
    return cached ? { ...cached, season: k.season, episode: k.episode } : undefined;
  }

  function noteSourceProgress(values: Map<number, SourceProgress>, readAt: number, firstRead: boolean): void {
    if (!lib.followsSharedWatchState) return;
    a.batch(() => {
      for (const [id, progress] of values) {
        // Watched only by the server's say-so until now, and no longer: the title's mark goes too.
        if (lib.playedOnlyOnServer(id) && (!progress.played || progress.seconds > 0)) {
          const key = a.titleKeyOf(id);
          if (key !== undefined) a.noteMark(key, { watched: false, at: progress.lastPlayedAt ?? readAt });
        }
        const onlyPlayed = progress.played && progress.seconds === 0;
        if (onlyPlayed !== a.sourcePlayed.has(id)) {
          if (onlyPlayed) a.sourcePlayed.add(id); else a.sourcePlayed.delete(id);
          a.dirty.add("sourcePlayed");
        }
        const current = a.positions[id];
        if (progress.seconds > 0) {
          const watchedAt = progress.lastPlayedAt ?? (firstRead ? undefined : readAt);
          a.takePosition(id, putioRead(Math.floor(progress.seconds), progress.lastPlayedAt ?? readAt, watchedAt));
        } else if (progress.played) {
          // A position saved here after the read began is newer.
          if (!current || a.watched[id] !== undefined || current.at >= readAt) continue;
          a.commit(id, { seconds: 0, at: readAt, source: "putio", watchedAt: latest(current.watchedAt, progress.lastPlayedAt), pending: false }, readAt);
        } else {
          const played = progress.lastPlayedAt;
          if (!current || a.watched[id] !== undefined || current.seconds <= 0 || played === undefined || current.at >= played) continue;
          a.commit(id, { seconds: 0, at: played, source: "putio", watchedAt: current.watchedAt, pending: false }, undefined);
        }
      }
    });
  }

  async function applySource(key: SourceKey, read: SourceLibrary, deps: SourceMatchDeps, readAt = Date.now()): Promise<void> {
    if (removedSince(key)) return;
    const firstRead = a.snapshot.sources?.[key] === undefined;
    sourceKeys.rememberAll(read.items.flatMap(({ entry }) => (entry.source ? [[entry.id, entry.source.fileKey] as const] : [])));
    const matched: LibraryEntry[] = new Array(read.items.length);
    let next = 0;
    const worker = async () => {
      while (next < read.items.length) {
        const i = next++;
        const item = read.items[i]!;
        matched[i] = { ...item.entry, match: await sourceMatch(item, deps) };
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    // Signed out, or this source removed, since the writes were handed out.
    if (removedSince(key)) return;
    const seen = new Set(matched.map((e) => e.id));
    const others = a.snapshot.entries.filter((e) => sourceKeyOf(e) !== key);
    const unseen = read.complete ? [] : a.snapshot.entries.filter((e) => sourceKeyOf(e) === key && !seen.has(e.id));
    const mine = [...matched, ...unseen];
    a.snapshot = { ...a.snapshot, entries: [...others, ...mine], sources: { ...a.snapshot.sources, [key]: { readAt, count: mine.length, complete: read.complete } } };
    writeJSON(keys.matches, a.matches);
    // As native: an item the read says nothing about is neither started nor played there.
    const progress = new Map<number, SourceProgress>();
    for (const item of read.items) progress.set(item.entry.id, item.progress ?? { seconds: item.entry.startFrom, played: false });
    a.batch(() => {
      noteSourceProgress(progress, readAt, firstRead);
      // Titles of files watched (or played on the server) are seen, as after native's refresh.
      lib.recordTitleMarks();
      // The library is written once, with its played-on-the-server files, and shown.
      a.dirty.add("sourcePlayed");
    });
  }

  function removeSource(key: SourceKey): void {
    if (key === "putio") return;
    // A read of it still running must not write its entries back.
    a.sourceRemovals.set(key, (a.sourceRemovals.get(key) ?? 0) + 1);
    const ids = new Set(a.snapshot.entries.filter((e) => sourceKeyOf(e) === key).map((e) => e.id));
    if (!ids.size && a.snapshot.sources?.[key] === undefined) return;
    const { [key]: _gone, ...sources } = a.snapshot.sources ?? {};
    const without = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => !ids.has(Number(id))));
    for (const id of ids) a.sourcePlayed.delete(id);
    a.snapshot = { ...a.snapshot, entries: a.snapshot.entries.filter((e) => sourceKeyOf(e) !== key), sources, sourcePlayed: a.sourcePlayed.size ? [...a.sourcePlayed] : undefined };
    writeJSON(keys.library, a.snapshot);
    if (!ids.size) {
      a.emit();
      return;
    }
    if (Object.keys(a.overrides.files).some((id) => ids.has(Number(id)))) {
      a.overrides = { ...a.overrides, files: without(a.overrides.files) };
      writeJSON(keys.matchOverrides, a.overrides);
    }
    const choices = allChoices();
    if (Object.keys(choices).some((id) => ids.has(Number(id)))) replaceChoices(without(choices));
    // Written and shown once, at the end of the batch.
    a.batch(() => {
      a.positions = without(a.positions);
      a.watched = without(a.watched);
      a.hiddenCards = without(a.hiddenCards);
      a.durations = without(a.durations);
      for (const part of ["positions", "watched", "hiddenCards", "durations"] as const) a.dirty.add(part);
    });
  }

  return { applySource, removeSource, noteSourceProgress };
}
