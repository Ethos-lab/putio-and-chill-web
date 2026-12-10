/** Two tabs share one person in localStorage, but each holds its own in memory (the library's maps, My List, the
 * searches, the profile controller). When another tab applies another profile, or signs out or in, this tab's person
 * is someone else's: it stops writing (`freezeStorage`), its profile controller stops (no capture or save), and it loads
 * again as the browser is now. */
import { APPLIED_KEY } from "./profiles/appliedRecord";
import { forgetWritten, freezeStorage, keys, lastWritten, readString } from "./storage";

/** The keys that say who the browser is: the profile applied and the put.io sign-in. */
const WHO_KEYS: readonly string[] = [APPLIED_KEY, keys.putioToken];

/** A `storage` event (only ever from another tab) that changed who the browser is. A null key: the storage was
 * cleared. */
export function changedWhoElsewhere(event: { key: string | null; oldValue: string | null; newValue: string | null }): boolean {
  if (event.key === null) return true;
  return WHO_KEYS.includes(event.key) && event.oldValue !== event.newValue;
}

/** Listens for another tab changing who the browser is; then, once: writes stop, `stop` runs (the controller lets
 * go), and `reload`. A tab restored from the back/forward cache (`pageshow` with `persisted`) or shown again
 * (`visibilitychange`) missed that tab's `storage` event: it compares the stored profile and sign-in with what this tab
 * has (the values at the start, or what it wrote itself since). Returns the function that stops listening. */
export function watchOtherTabs(options: { stop: () => void; reload?: () => void; target?: EventTarget; doc?: EventTarget & { visibilityState?: string } }): () => void {
  const target = options.target ?? window;
  const doc = options.doc ?? (typeof document === "undefined" ? undefined : document);
  const reload = options.reload ?? (() => window.location.reload());
  forgetWritten();
  const atStart = new Map(WHO_KEYS.map((key) => [key, readString(key)] as const));
  let retired = false;
  const retire = () => {
    retired = true;
    freezeStorage();
    try {
      options.stop();
    } finally {
      reload();
    }
  };
  const onStorage = (event: Event) => {
    if (retired || !changedWhoElsewhere(event as StorageEvent)) return;
    retire();
  };
  const differsFromThisTab = () => WHO_KEYS.some((key) => {
    const mine = lastWritten(key);
    return readString(key) !== (mine === undefined ? atStart.get(key) ?? null : mine);
  });
  const onPageShow = (event: Event) => {
    if (retired || !(event as PageTransitionEvent).persisted || !differsFromThisTab()) return;
    retire();
  };
  const onVisibility = () => {
    if (retired || doc?.visibilityState !== "visible" || !differsFromThisTab()) return;
    retire();
  };
  target.addEventListener("storage", onStorage);
  target.addEventListener("pageshow", onPageShow);
  doc?.addEventListener("visibilitychange", onVisibility);
  return () => {
    target.removeEventListener("storage", onStorage);
    target.removeEventListener("pageshow", onPageShow);
    doc?.removeEventListener("visibilitychange", onVisibility);
  };
}
