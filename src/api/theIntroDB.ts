// src/api/theIntroDB.ts
/** Community intro times from TheIntroDB (theintrodb.org): read-only, no key, one episode per request, only for the
 * episode playing. Its CORS allows any origin, so the browser asks it directly. */
export const THE_INTRO_DB = "https://api.theintrodb.org/v4/media";

export class IntroDBError extends Error {
  constructor(readonly status: number) { super(`TheIntroDB answered ${status}`); }
}

interface Segment { start_ms?: number | null; end_ms?: number | null }

export async function theIntroDBRange(show: number, season: number, episode: number, durationMs?: number,
  fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<{ start: number; end: number } | undefined> {
  const url = new URL(THE_INTRO_DB);
  url.searchParams.set("tmdb_id", String(show));
  url.searchParams.set("season", String(season));
  url.searchParams.set("episode", String(episode));
  if (durationMs !== undefined && durationMs > 0) url.searchParams.set("duration_ms", String(durationMs));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url.toString(), { headers: { Accept: "application/json" }, signal: controller.signal });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new IntroDBError(response.status);
    const body = (await response.json()) as { intro?: Segment[] };
    for (const s of body.intro ?? []) {
      if (typeof s.end_ms !== "number") continue;
      return { start: (s.start_ms ?? 0) / 1000, end: s.end_ms / 1000 };
    }
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
