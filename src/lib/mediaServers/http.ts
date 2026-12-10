/** Requests to media servers: a timeout per request, the caller's abort, and errors that name only the service and
 * the status (never a URL or a header: they can hold a token). */
export class HttpError extends Error {
  constructor(readonly service: string, readonly status: number) { super(`${service} answered ${status}.`); this.name = "HttpError"; }
}
export class ReachError extends Error {
  constructor(readonly service: string) { super(`Couldn't reach ${service}.`); this.name = "ReachError"; }
}
export class TimeoutError extends Error {
  constructor(readonly service: string) { super(`${service} took too long.`); this.name = "TimeoutError"; }
}
export interface Requester { fetch: typeof fetch; service: string; timeoutMs: number }

export async function request(r: Requester, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), r.timeoutMs);
  const onAbort = () => timeout.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) timeout.abort();
  try {
    const response = await r.fetch(url, { ...init, signal: timeout.signal, credentials: "omit" });
    if (!response.ok) throw new HttpError(r.service, response.status);
    return response;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (timeout.signal.aborted) throw new TimeoutError(r.service);
    throw new ReachError(r.service);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function requestJSON<T>(r: Requester, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const response = await request(r, url, { ...init, headers: { Accept: "application/json", ...(init.headers as Record<string, string> | undefined) } }, signal);
  const text = await response.text();
  return (text ? JSON.parse(text) : {}) as T;
}

/** fetch's option for Chromium's Local Network Access; ignored elsewhere. */
export const localNetworkInit = (reach: "direct" | "localNetwork" | "blocked"): RequestInit =>
  reach === "localNetwork" ? ({ targetAddressSpace: "local" } as RequestInit) : {};
