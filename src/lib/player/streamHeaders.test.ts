import { describe, expect, it } from "vitest";
import { headersFor } from "./streamHeaders";

const plex = { url: "https://10-0-0-5.abc.plex.direct:32400/video/:/transcode/universal/start.m3u8?session=1", headers: { "X-Plex-Token": "SECRET-123" } };

describe("an HLS stream's headers", () => {
  it("go to the stream's own origin", () => {
    expect(headersFor("https://10-0-0-5.abc.plex.direct:32400/video/:/transcode/universal/session/1/base/index.m3u8", plex)).toEqual({ "X-Plex-Token": "SECRET-123" });
    expect(headersFor("https://10-0-0-5.abc.plex.direct:32400/segment/0.ts", plex)).toEqual({ "X-Plex-Token": "SECRET-123" });
  });
  it("a relative address is the stream's", () => {
    expect(headersFor("session/1/base/00001.ts", plex)).toEqual({ "X-Plex-Token": "SECRET-123" });
  });
  it("never to another host, port or scheme", () => {
    expect(headersFor("https://cdn.example.com/segment/0.ts", plex)).toEqual({});
    expect(headersFor("https://10-0-0-5.abc.plex.direct:32401/segment/0.ts", plex)).toEqual({});
    expect(headersFor("http://10-0-0-5.abc.plex.direct:32400/segment/0.ts", plex)).toEqual({});
    const jellyfin = { url: "http://192.168.1.20:8096/Videos/abc/master.m3u8", headers: { Authorization: "MediaBrowser Token=\"SECRET-123\"" } };
    expect(headersFor("http://192.168.1.20:8096/Videos/abc/hls1/main/0.ts", jellyfin)).toEqual(jellyfin.headers);
    expect(headersFor("http://192.168.1.21:8096/Videos/abc/hls1/main/0.ts", jellyfin)).toEqual({});
  });
  it("nothing for an address that doesn't parse or has no origin", () => {
    expect(headersFor("data:text/plain,hi", plex)).toEqual({});
    expect(headersFor("http://[bad", plex)).toEqual({});
    expect(headersFor("x", { url: "not a url", headers: { A: "b" } })).toEqual({});
  });
});
