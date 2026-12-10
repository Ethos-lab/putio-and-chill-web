// rangeReader.ts
/** HTTP Range reads of a file. Anything but 206 Partial Content is refused (and the download aborted at once), so
 * a host that ignores Range never streams a whole video. */
export type RangeRead = (offset: number, length: number) => Promise<Uint8Array>;
export class RangeRefused extends Error {}

export function rangeReader(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = 8000): RangeRead {
  return async (offset, length) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal: controller.signal });
      if (response.status !== 206) {
        controller.abort();
        throw new RangeRefused(`HTTP ${response.status}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      return bytes.length > length ? bytes.subarray(0, length) : bytes;
    } finally {
      clearTimeout(timer);
    }
  };
}
