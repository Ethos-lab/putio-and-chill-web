/** The app's one transfer watcher: put.io's transfer list (cached per account), read every 5 s while a download the
 * app sent is running (with the Library open, any transfer) and every 60 s otherwise (signed in only). Finished downloads the app sent are looked through once (a fake is
 * removed) and season and episode downloads are settled, whichever page is open. Marks read it with useTransfers. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { PutioTransfer } from "../api/putio";
import { normalizeHash } from "../api/sources/magnet";
import { badReleases } from "../lib/badReleases";
import { fakeMessage, isFakeTransfer, reviewFinishedDownload } from "../lib/fakeDownloads";
import { pendingTransfers, type PendingTransfer } from "../lib/smartGet";
import { accountKey, isDone, pollInterval, stallStep, type StallState } from "../lib/transfers";
import { seedReplaced } from "../lib/versionReplaceRun";
import { refreshLibrary, replaceVersions, settlePacks, useToast } from "./hooks";
import { useKids } from "./kids";
import { useSession } from "./session";

export interface Transfers {
  live: PutioTransfer[];
  pending: PendingTransfer[];
  /** put.io's transfers by info-hash (lowercase hex). */
  byHash: Map<string, PutioTransfer>;
  /** Transfers downloading with no progress and no peers for a while. */
  stalled: Set<number>;
  isError: boolean;
}

const empty: Transfers = { live: [], pending: [], byHash: new Map(), stalled: new Set(), isError: false };

// Kept outside React's tree too: Versions opened by Get & Watch renders in a root of its own.
let current = empty;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function publish(value: Transfers) {
  current = value;
  listeners.forEach((l) => l());
}

/** The watcher's last value, for code outside React (making room reads which folders are busy). */
export const currentTransfers = (): Transfers => current;

export function useTransfers(): Transfers {
  return useSyncExternalStore(subscribe, () => current);
}

/** Pages showing every transfer (the Library) while mounted. */
let watchingAll = 0;

/** For the Library: reads put.io's list when it opens, and every 5 s while any transfer runs (not only the app's). */
export function useEveryTransfer() {
  const client = useQueryClient();
  useEffect(() => {
    watchingAll += 1;
    // A fresh read; the poll that follows picks the faster pace.
    void client.invalidateQueries({ queryKey: ["transfers"] });
    return () => { watchingAll -= 1; };
  }, [client]);
}

export function TransfersProvider({ children }: { children: ReactNode }) {
  const { putio, putioToken } = useSession();
  const showToast = useToast();
  // A Kids profile hears nothing about downloads (they may be titles it can't see); the work itself goes on.
  const kids = useRef(false);
  kids.current = useKids().active;
  const toast = useCallback((message: string) => { if (!kids.current) showToast(message); }, [showToast]);
  // One cache entry per account: another account never sees this one's list (invalidating ["transfers"] hits it).
  const account = accountKey(putioToken);
  const accountNow = useRef(account);
  accountNow.current = account;
  const transfers = useQuery({
    queryKey: ["transfers", account],
    queryFn: () => putio!.transfers(),
    enabled: Boolean(putio),
    refetchInterval: (query) => pollInterval(pendingTransfers(), query.state.data ?? [], Date.now(), watchingAll > 0),
  });
  const data = putio ? transfers.data : undefined;
  const finished = useRef(new Set<number>());
  // Finished downloads the app sent are looked through once: a fake (a program, or no video) is removed.
  const doneSince = useRef(new Map<number, number>());
  const reviewing = useRef(new Set<number>());
  const reviewed = useRef(new Set<number>());
  // Reviewed and not fake: season and episode downloads among them are settled (once each, kept across loads).
  const genuine = useRef(new Set<number>());
  const stalls = useRef(new Map<number, StallState>());
  // Bumped when a review or a settle changes what the marks and the Library show.
  const [reviews, setReviews] = useState(0);

  // Another account (or signing out) forgets what was seen, so finished ids of one never count for the other.
  useEffect(() => () => {
    [finished, reviewing, reviewed, genuine].forEach((r) => r.current.clear());
    doneSince.current.clear();
    stalls.current.clear();
  }, [account]);

  // A transfer that finishes adds files: read the library again (once per transfer).
  useEffect(() => {
    if (!putio || !data) return;
    const done = data.filter(isDone).map((t) => t.id).filter((id) => !finished.current.has(id));
    if (!done.length) return;
    const first = finished.current.size === 0;
    done.forEach((id) => finished.current.add(id));
    if (!first) void refreshLibrary(putio);
  }, [data, putio]);

  useEffect(() => {
    if (!putio || !data) return;
    const pending = pendingTransfers();
    const bad = badReleases();
    for (const t of data.filter(isDone)) {
      const p = pending.find((x) => x.transferID === t.id);
      if (!p || reviewed.current.has(t.id) || reviewing.current.has(t.id) || isFakeTransfer(t, p, bad)) continue;
      if (!doneSince.current.has(t.id)) doneSince.current.set(t.id, Date.now());
      reviewing.current.add(t.id);
      const started = account;
      void reviewFinishedDownload(putio, t, p, doneSince.current.get(t.id)!).then((result) => {
        reviewing.current.delete(t.id);
        // Signed out or into another account meanwhile: the old client must not read into the new library.
        if (accountNow.current !== started) return;
        if (result === "wait") return;
        reviewed.current.add(t.id);
        if (result === "ok") genuine.current.add(t.id);
        if (result === "fake") {
          toast(fakeMessage);
          void refreshLibrary(putio);
        }
        setReviews((n) => n + 1);
      });
    }
    // `account` changes with `putio`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, putio, toast]);

  useEffect(() => {
    if (!putio || !data) return;
    const pending = pendingTransfers();
    const items = data.filter((t) => genuine.current.has(t.id))
      .flatMap((t) => { const p = pending.find((x) => x.transferID === t.id); return p ? [{ transfer: t, pending: p }] : []; });
    const started = account;
    if (items.length) void settlePacks(putio, items, toast, () => accountNow.current === started).then((n) => { if (n) setReviews((x) => x + 1); });
    // Reviews and every poll (a failed read tries again) drive this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transfers.dataUpdatedAt, reviews, putio]);

  // Keep one version: once a genuine finished download is in the library (packs settled first), its old copies go to
  // put.io's Trash, each once. Guarded by the account it started with: a run ending after a switch acts on nothing.
  useEffect(() => {
    if (!putio || !data) return;
    const pending = pendingTransfers();
    seedReplaced(account, data.filter(isDone).map((t) => t.id), pending.map((p) => p.transferID));
    const items = data.filter((t) => genuine.current.has(t.id))
      .flatMap((t) => { const p = pending.find((x) => x.transferID === t.id); return p ? [{ transfer: t, pending: p }] : []; });
    if (!items.length) return;
    const started = account;
    void replaceVersions(putio, started, data, items, toast, () => accountNow.current === started)
      .then((n) => { if (n) setReviews((x) => x + 1); })
      .catch((error) => console.warn("Keep one version: the check failed", error));
    // Reviews, settles and every poll drive this, like the settle above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transfers.dataUpdatedAt, reviews, putio]);

  const value = useMemo<Transfers>(() => {
    const live = data ?? [];
    const now = Date.now();
    const stalled = new Set<number>();
    for (const t of live) {
      const step = stallStep(stalls.current.get(t.id), t, now);
      if (step.state) stalls.current.set(t.id, step.state); else stalls.current.delete(t.id);
      if (step.stalled) stalled.add(t.id);
    }
    const byHash = new Map<string, PutioTransfer>();
    for (const t of live) {
      const hash = normalizeHash(t.hash);
      if (hash) byHash.set(hash, t);
    }
    return { live, pending: putio ? pendingTransfers() : [], byHash, stalled, isError: Boolean(putio) && transfers.isError };
    // `reviews` re-reads what reviews and settles saved; a new poll (dataUpdatedAt) re-reads the sent downloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, transfers.dataUpdatedAt, transfers.isError, reviews, putio]);

  useEffect(() => { publish(value); }, [value]);
  useEffect(() => () => publish(empty), []);

  return <>{children}</>;
}
