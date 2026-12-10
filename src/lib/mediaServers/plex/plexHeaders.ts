import { CLIENT_NAME, CLIENT_VERSION } from "../http";

/** Header values are plain printable ASCII (native drops anything else). */
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, "").trim() || "-";

/** The X-Plex-* headers: this install's name and id, and the token when there is one. */
export function plexHeaders(deviceID: string, token?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/json",
    "X-Plex-Product": ascii(CLIENT_NAME),
    "X-Plex-Version": ascii(CLIENT_VERSION),
    "X-Plex-Client-Identifier": ascii(deviceID),
    "X-Plex-Platform": "Web",
    "X-Plex-Device-Name": "Web browser",
  };
  if (token) h["X-Plex-Token"] = ascii(token);
  return h;
}
