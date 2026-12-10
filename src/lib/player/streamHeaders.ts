/** The headers hls.js adds to one of a stream's requests: a Plex or Jellyfin stream's sign-in goes only to the
 * stream's own origin (scheme, host and port), never to another host a playlist points at. */
export function headersFor(url: string, stream: { url: string; headers: Record<string, string> }): Record<string, string> {
  try {
    const own = new URL(stream.url).origin;
    return own !== "null" && new URL(url, stream.url).origin === own ? stream.headers : {};
  } catch {
    return {};
  }
}
