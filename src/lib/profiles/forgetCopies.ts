/** What sign-out forgets of the profiles in this browser when the profile code never loaded (a quick sign-out, or a
 * 401 at launch): every account's copies of the family's profile files, the pick, held history and main's unsent
 * positions. Only the deleted-here memory stays (so a profile deleted here isn't brought back). Kept apart from
 * `Profiles`, so the first page load doesn't carry the profile code. */

/** How long a deletion here is remembered. */
export const DELETED_FOR_MS = 30 * 86_400_000;

const COPIES = /^pc\.profiles\.[A-Za-z0-9._-]+\.v1$/u;
const PER_ACCOUNT = /^pc\.profile\.(?:active|unclaimed|mainUnsent)\./u;

export function forgetProfileCopies(now: number = Date.now()): void {
  let keys: string[];
  try {
    keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => k !== null);
  } catch {
    return;
  }
  for (const key of keys) {
    try {
      if (PER_ACCOUNT.test(key)) localStorage.removeItem(key);
      else if (COPIES.test(key)) {
        const deleted = recentDeletions(localStorage.getItem(key), now);
        if (Object.keys(deleted).length === 0) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify({ profiles: [], savedAt: {}, deleted, missingOnce: [], photoUnsent: [] }));
      }
    } catch {
      // Storage blocked: nothing more to do.
    }
  }
}

function recentDeletions(raw: string | null, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? "null");
    if (typeof parsed !== "object" || parsed === null) return out;
    const deleted = (parsed as { deleted?: unknown }).deleted;
    if (typeof deleted !== "object" || deleted === null || Array.isArray(deleted)) return out;
    for (const [id, at] of Object.entries(deleted)) {
      // As an own key, whatever the id (`__proto__` included).
      if (typeof at === "number" && now - at < DELETED_FOR_MS) Object.defineProperty(out, id, { value: at, enumerable: true, writable: true, configurable: true });
    }
  } catch {
    // Unreadable: nothing kept.
  }
  return out;
}
