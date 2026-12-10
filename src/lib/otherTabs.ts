/** Two tabs share one person in localStorage, but each holds its own in memory (the library's maps, My List, the
 * searches, the profile controller). When another tab applies another profile, or signs out or in, this tab's person
 * is someone else's: it stops writing (`freezeStorage`), its profile controller stops (no capture or save), and it loads
 * again as the browser is now. */
import { APPLIED_KEY } from "./profiles/appliedRecord";
import { freezeStorage, keys } from "./storage";

/** The keys that say who the browser is: the profile applied and the put.io sign-in. */
const WHO_KEYS: readonly string[] = [APPLIED_KEY, keys.putioToken];

/** A `storage` event (only ever from another tab) that changed who the browser is. A null key: the storage was
 * cleared. */
export function changedWhoElsewhere(event: { key: string | null; oldValue: string | null; newValue: string | null }): boolean {
  if (event.key === null) return true;
  return WHO_KEYS.includes(event.key) && event.oldValue !== event.newValue;
}

/** Listens for another tab changing who the browser is; then, once: writes stop, `stop` runs (the controller lets
 * go), and `reload`. Returns the function that stops listening. */
export function watchOtherTabs(options: { stop: () => void; reload?: () => void; target?: EventTarget }): () => void {
  const target = options.target ?? window;
  const reload = options.reload ?? (() => window.location.reload());
  let retired = false;
  const onStorage = (event: Event) => {
    if (retired || !changedWhoElsewhere(event as StorageEvent)) return;
    retired = true;
    freezeStorage();
    try {
      options.stop();
    } finally {
      reload();
    }
  };
  target.addEventListener("storage", onStorage);
  return () => target.removeEventListener("storage", onStorage);
}
