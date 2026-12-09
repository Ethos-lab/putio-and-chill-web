/** What the browser's recipe fetcher and the source proxy (a Cloudflare Pages Function) share. Fetch and streams
 * only, no DOM and no app code, so a Worker can import it. */

/** Answers bigger than this are cut. */
export const MAX_ANSWER_BYTES = 5_000_000;

export const SOURCE_PROXY_PREFIX = "/proxy/source/";

/** The proxy address for one of a recipe's addresses. */
export const sourceProxyURL = (recipeID: string, url: string) => `${SOURCE_PROXY_PREFIX}${encodeURIComponent(recipeID)}?url=${encodeURIComponent(url)}`;

/** Reads a body up to MAX_ANSWER_BYTES and says whether it was cut. */
export async function readCapped(response: Response, max = MAX_ANSWER_BYTES): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // A cut can split a character; the decoder leaves a replacement character there.
  return { text: new TextDecoder().decode(bytes), truncated };
}
