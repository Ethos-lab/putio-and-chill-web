/** HTTP Range reads of a file. Anything but 206 Partial Content is refused (and the download aborted at once, its body
 * never read), so a host that ignores Range never streams a whole video. A 206 is read through its stream and cut off
 * once `length` bytes have arrived, whatever its headers say: the byte cap is the guarantee. Content-Range and
 * Content-Length are only checked when the page can see them (cross-origin they may be hidden). */
export type RangeRead = (offset: number, length: number) => Promise<Uint8Array>;
export class RangeRefused extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export function rangeReader(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = 8000, signal?: AbortSignal): RangeRead {
  return async (offset, length) => {
    if (!Number.isInteger(offset) || offset < 0) throw new RangeError(`bad offset ${offset}`);
    if (!Number.isInteger(length)) throw new RangeError(`bad length ${length}`);
    if (length <= 0) return new Uint8Array(0);
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal: controller.signal });
      if (response.status !== 206) throw new RangeRefused(`HTTP ${response.status}`, response.status);
      const range = /^bytes (\d+)-(\d+)\//.exec(response.headers.get("content-range") ?? "");
      if (range && (Number(range[1]) !== offset || Number(range[2]) - Number(range[1]) + 1 > length)) throw new RangeRefused("Content-Range differs from the request");
      if (Number(response.headers.get("content-length") ?? 0) > length) throw new RangeRefused("more than asked for");
      return await readUpTo(response, length, controller.signal);
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  };
}

async function readUpTo(response: Response, length: number, signal: AbortSignal): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(await response.arrayBuffer()).subarray(0, length);
  const reader = response.body.getReader();
  const out = new Uint8Array(length);
  let got = 0;
  // A stalled body must end the read when the timer or the caller aborts, whether or not the stream notices.
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(new DOMException("aborted", "AbortError"));
    if (signal.aborted) fail(); else signal.addEventListener("abort", fail, { once: true });
  });
  aborted.catch(() => {});
  try {
    while (got < length) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      const take = Math.min(value.length, length - got);
      out.set(value.subarray(0, take), got);
      got += take;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return out.subarray(0, got);
}
