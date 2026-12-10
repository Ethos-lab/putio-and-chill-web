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

/** How the app names itself to media servers (Jellyfin's `Client` and `Version`, as native). */
export const CLIENT_NAME = "Putio and Chill";
export const CLIENT_VERSION = "5.0";

export class ParseError extends Error {
  constructor(readonly service: string) { super(`${service}'s reply wasn't readable.`); this.name = "ParseError"; }
}

/** One request whose timeout stays armed until `finish()`, so it can cover reading the body. */
async function send(r: Requester, url: string, init: RequestInit, signal?: AbortSignal) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), r.timeoutMs);
  const callers = [signal, init.signal ?? undefined].filter((s): s is AbortSignal => s !== undefined);
  const onAbort = () => abort.abort();
  for (const s of callers) s.addEventListener("abort", onAbort, { once: true });
  if (callers.some((s) => s.aborted)) abort.abort();
  const finish = () => {
    clearTimeout(timer);
    for (const s of callers) s.removeEventListener("abort", onAbort);
  };
  /** Maps a failure to our errors: nothing of the URL, headers or body reaches a message. */
  const fail = (error: unknown): never => {
    if (error instanceof HttpError || error instanceof ParseError) throw error;
    if (callers.some((s) => s.aborted)) throw new DOMException("Aborted", "AbortError");
    if (abort.signal.aborted) throw new TimeoutError(r.service);
    throw new ReachError(r.service);
  };
  try {
    const response = await r.fetch(url, { ...init, signal: abort.signal, credentials: "omit" });
    if (!response.ok) throw new HttpError(r.service, response.status);
    return { response, finish, fail };
  } catch (error) {
    finish();
    return fail(error);
  }
}

export async function request(r: Requester, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
  const { response, finish } = await send(r, url, init, signal);
  finish();
  return response;
}

export async function requestJSON<T>(r: Requester, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  const { response, finish, fail } = await send(r, url, { ...init, headers }, signal);
  try {
    const text = await response.text();
    try {
      return (text ? JSON.parse(text) : {}) as T;
    } catch {
      throw new ParseError(r.service);
    }
  } catch (error) {
    return fail(error);
  } finally {
    finish();
  }
}

/** The body as text, read while the timeout and the caller's abort still run. */
export async function requestText(r: Requester, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<string> {
  const { response, finish, fail } = await send(r, url, init, signal);
  try {
    return await response.text();
  } catch (error) {
    return fail(error);
  } finally {
    finish();
  }
}

/** The body's bytes, at most `maxBytes` of them, read while the timeout and the caller's abort still run. A
 * `Content-Length` above the cap, or a body that runs past it, is a ParseError, and nothing more is read. The caller
 * decodes (a subtitle file may be in a legacy encoding). */
export async function requestCappedBytes(r: Requester, url: string, init: RequestInit, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
  const { response, finish, fail } = await send(r, url, init, signal);
  const reader = response.body?.getReader();
  try {
    if (Number(response.headers.get("content-length")) > maxBytes) throw new ParseError(r.service);
    if (!reader) return new Uint8Array();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new ParseError(r.service);
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
    return bytes;
  } catch (error) {
    reader?.cancel().catch(() => {});
    return fail(error);
  } finally {
    finish();
  }
}

/** fetch's option for Chromium's Local Network Access; ignored elsewhere. */
export const localNetworkInit = (reach: "direct" | "localNetwork" | "blocked"): RequestInit =>
  reach === "localNetwork" ? ({ targetAddressSpace: "local" } as RequestInit) : {};
