/** Community intro times from TheIntroDB (theintrodb.org): read-only, no key, one episode per request, only for the
 * episode playing. Its CORS allows any origin, so the browser asks it directly. */
export const THE_INTRO_DB = "https://api.theintrodb.org/v4/media";

export class IntroDBError extends Error {
  constructor(readonly status: number) { super(`TheIntroDB answered ${status}`); }
}

const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** `signal` is the caller's (the play ended); the 4 s timeout aborts the ask too. */
export async function theIntroDBRange(show: number, season: number, episode: number, durationMs?: number,
  fetchImpl: typeof fetch = fetch, timeoutMs = 4000, signal?: AbortSignal): Promise<{ start: number; end: number } | undefined> {
  if (signal?.aborted) throw new DOMException("aborted", "AbortError");
  const url = new URL(THE_INTRO_DB);
  url.searchParams.set("tmdb_id", String(show));
  url.searchParams.set("season", String(season));
  url.searchParams.set("episode", String(episode));
  if (durationMs !== undefined && durationMs > 0) url.searchParams.set("duration_ms", String(durationMs));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort);
  try {
    const response = await fetchImpl(url.toString(), {
      headers: { Accept: "application/json" }, signal: controller.signal, referrerPolicy: "no-referrer", credentials: "omit",
    });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new IntroDBError(response.status);
    const body: unknown = await response.json();
    const intro = typeof body === "object" && body !== null ? (body as { intro?: unknown }).intro : undefined;
    if (!Array.isArray(intro)) throw new IntroDBError(response.status);
    for (const s of intro as unknown[]) {
      if (typeof s !== "object" || s === null) continue;
      const { start_ms, end_ms } = s as { start_ms?: unknown; end_ms?: unknown };
      if (!num(end_ms) || !(start_ms === null || start_ms === undefined || num(start_ms))) continue;
      const start = (start_ms ?? 0) / 1000, end = end_ms / 1000;
      if (end > start) return { start, end };
    }
    return undefined;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
