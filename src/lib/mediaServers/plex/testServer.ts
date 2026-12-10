/** A Plex Media Server and plex.tv in memory, for tests and the dev fake mode (src/dev/fakeMediaServers.ts). Nothing
 * shipped imports them. It holds a "Movies" section (Inside Out, tmdb://150540, and a home video) and a "TV Shows" section (Bluey
 * S01E04, show tmdb://82728, with intro and credits markers). `/identity` answers without a token; everything else
 * answers 401 unless the `X-Plex-Token` header carries the server's token. */

export interface FakePlexRequest { method: string; host: string; path: string; url: string; query: URLSearchParams; token: string | null; range: string | null }

type Item = Record<string, unknown> & { ratingKey: string; section: string; type: string };

function library(): Item[] {
  return [
    {
      section: "1", ratingKey: "501", key: "/library/metadata/501", type: "movie", title: "Inside Out", year: 2015,
      Guid: [{ id: "imdb://tt2096673" }, { id: "tmdb://150540" }], duration: 5_700_000, addedAt: 1_762_000_000,
      viewOffset: 600_000, lastViewedAt: 1_763_000_000,
      Media: [{ container: "mp4", videoCodec: "h264", audioCodec: "aac", Part: [{ key: "/library/parts/601/1762000000/file.mp4", file: "/data/Movies/Inside Out (2015)/Inside Out (2015).mp4", size: 1_500_000_000 }] }],
    },
    {
      section: "1", ratingKey: "502", type: "movie", title: "Home Video", duration: 1_200_000, addedAt: 1_762_050_000, viewCount: 2,
      Media: [{ container: "mkv,webm", videoCodec: "hevc", audioCodec: "eac3", Part: [{ key: "/library/parts/602/1/file.mkv" }] }],
    },
    { section: "2", ratingKey: "700", type: "show", title: "Bluey", Guid: [{ id: "tvdb://353080" }, { id: "tmdb://82728" }] },
    {
      section: "2", ratingKey: "704", key: "/library/metadata/704", type: "episode", title: "Hotel", grandparentRatingKey: "700", grandparentTitle: "Bluey",
      parentIndex: 1, index: 4, duration: 420_000, addedAt: 1_762_100_000, viewCount: 1, viewOffset: 0, lastViewedAt: 1_763_600_000,
      Guid: [{ id: "tmdb://1586043" }],
      Media: [{ container: "mkv", videoCodec: "h264", audioCodec: "aac", Part: [{ key: "/library/parts/804/1/file.mkv", file: "/data/TV/Bluey/Season 01/Bluey S01E04.mkv", size: 150_000_000 }] }],
    },
  ];
}

/** What a listing leaves out and the item's own page has: the streams, and the markers when asked for. */
const STREAMS: Record<string, unknown[]> = {
  "704": [
    { id: 9000, streamType: 1, codec: "h264" },
    { id: 9100, streamType: 2, codec: "aac", languageCode: "eng" },
    { id: 9001, streamType: 3, codec: "srt", languageCode: "eng", displayTitle: "English (SRT External)", key: "/library/streams/9001" },
    { id: 9002, streamType: 3, codec: "pgs", languageCode: "fra", displayTitle: "French (PGS)" },
    { id: 9003, streamType: 3, codec: "ass", languageCode: "jpn", displayTitle: "Japanese (ASS External)", key: "/library/streams/9003" },
    { id: 9004, streamType: 3, codec: "webvtt", languageCode: "spa", displayTitle: "Spanish (WEBVTT External)", key: "/library/streams/9004", forced: true, hearingImpaired: true },
  ],
};
const MARKERS: Record<string, unknown[]> = {
  "704": [
    { type: "intro", startTimeOffset: 15_000, endTimeOffset: 45_000 },
    { type: "credits", startTimeOffset: 370_000, endTimeOffset: 420_000, final: true },
    { type: "credits", startTimeOffset: 400_000, endTimeOffset: 420_000 },
  ],
};
const SRT = "1\n00:00:01,000 --> 00:00:03,000\nHello from Plex\n";
const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHola desde Plex\n";

export function fakePlex(o: {
  token?: string; serverID?: string; down?: string[]; failing?: (path: string) => number | undefined;
  /** In place of the default markers, by ratingKey. */
  markers?: Record<string, unknown[]>;
  /** Resume points in place of the defaults, in ms, by ratingKey. */
  viewOffsets?: Record<string, number>;
} = {}) {
  const markers = o.markers ?? MARKERS;
  const token = o.token ?? "T";
  const serverID = o.serverID ?? "m1";
  const items = library();
  for (const [key, ms] of Object.entries(o.viewOffsets ?? {})) {
    const item = items.find((i) => i.ratingKey === key);
    if (item) item.viewOffset = ms;
  }
  const requests: FakePlexRequest[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  const shown = (i: Item) => {
    const { section: _section, ...rest } = i;
    return rest;
  };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const url = new URL(req.url);
    const path = url.pathname;
    requests.push({ method: req.method, host: url.host, path, url: req.url, query: url.searchParams, token: req.headers.get("x-plex-token"), range: req.headers.get("range") });
    if (o.down?.includes(url.host)) throw new TypeError("Failed to fetch");
    const failure = o.failing?.(path);
    if (failure !== undefined) return json({}, failure);

    if (path === "/identity") return json({ MediaContainer: { size: 0, claimed: true, machineIdentifier: serverID, version: "1.41.0" } });
    if (req.headers.get("x-plex-token") !== token) return json({}, 401);

    if (path === "/library/sections") {
      return json({ MediaContainer: { size: 3, Directory: [
        { key: "1", type: "movie", title: "Movies" }, { key: "2", type: "show", title: "TV Shows" }, { key: "3", type: "artist", title: "Music" },
      ] } });
    }
    let m = /^\/library\/sections\/([^/]+)\/all$/.exec(path);
    if (m) {
      const type = { "1": "movie", "2": "show", "4": "episode" }[url.searchParams.get("type") ?? ""];
      const all = items.filter((i) => i.section === m![1] && i.type === type).map(shown);
      const start = Number(url.searchParams.get("X-Plex-Container-Start") ?? 0);
      const size = Number(url.searchParams.get("X-Plex-Container-Size") ?? 500);
      const page = all.slice(start, start + size);
      return json({ MediaContainer: { size: page.length, totalSize: all.length, offset: start, Metadata: page } });
    }
    m = /^\/library\/metadata\/([^/]+)$/.exec(path);
    if (m) {
      const item = items.find((i) => i.ratingKey === decodeURIComponent(m![1]!));
      if (!item) return json({}, 404);
      const full: Record<string, unknown> = structuredClone(shown(item));
      const media = (full.Media as { Part: Record<string, unknown>[] }[] | undefined)?.[0];
      if (media && STREAMS[item.ratingKey]) media.Part[0]!.Stream = STREAMS[item.ratingKey];
      if (url.searchParams.get("includeMarkers") === "1" && markers[item.ratingKey]) full.Marker = markers[item.ratingKey];
      return json({ MediaContainer: { size: 1, Metadata: [full] } });
    }
    if (path === "/:/timeline") {
      const item = items.find((i) => i.ratingKey === url.searchParams.get("ratingKey"));
      if (item) item.viewOffset = Number(url.searchParams.get("time"));
      return new Response("");
    }
    if (path === "/:/scrobble" || path === "/:/unscrobble") {
      const item = items.find((i) => i.ratingKey === url.searchParams.get("key"));
      if (!item) return json({}, 404);
      item.viewCount = path === "/:/scrobble" ? Number(item.viewCount ?? 0) + 1 : 0;
      return new Response("");
    }
    if (path === "/video/:/transcode/universal/stop") return new Response("");
    if (path === "/video/:/transcode/universal/start.m3u8") return new Response("#EXTM3U\n", { headers: { "content-type": "application/vnd.apple.mpegurl" } });
    if (path === "/library/streams/9001") return new Response(SRT);
    if (path === "/library/streams/9004") return new Response(VTT);
    if (path.startsWith("/library/parts/")) {
      const bytes = new Uint8Array(1024);
      return req.headers.has("range") ? new Response(bytes.slice(0, 16), { status: 206 }) : new Response(bytes);
    }
    return json({}, 404);
  };
  return { fetch, requests };
}

export interface FakePlexTVServer { name: string; serverID: string; token: string; connections: { uri: string; local: boolean; relay: boolean }[] }

/** plex.tv's PIN sign-in, account and resources (https://plex.tv/api/v2). A PIN's code is `code`; it is claimed
 * `claimAfterMs` (by `now`) after it was made, and then carries `accountToken`. `user` and `resources` answer 401
 * without that token in `X-Plex-Token`. */
export function fakePlexTV(o: { username: string; accountToken: string; servers: FakePlexTVServer[]; code?: string; claimAfterMs?: number; now?: () => number }) {
  const now = o.now ?? (() => Date.now());
  const pins = new Map<number, number>();
  let nextPin = 1;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const path = new URL(req.url).pathname.replace(/^\/api\/v2/, "");
    if (path === "/pins" && req.method === "POST") {
      const id = nextPin++;
      pins.set(id, now());
      return json({ id, code: o.code ?? "FAKE", authToken: null }, 201);
    }
    const pin = /^\/pins\/(\d+)$/.exec(path);
    if (pin) {
      const made = pins.get(Number(pin[1]));
      if (made === undefined) return json({}, 404);
      return json({ id: Number(pin[1]), code: o.code ?? "FAKE", authToken: now() >= made + (o.claimAfterMs ?? 0) ? o.accountToken : null });
    }
    if (req.headers.get("x-plex-token") !== o.accountToken) return json({}, 401);
    if (path === "/user") return json({ uuid: `uuid-${o.username}`, username: o.username });
    if (path === "/resources") {
      return json(o.servers.map((s) => ({ name: s.name, clientIdentifier: s.serverID, provides: "server", accessToken: s.token, connections: s.connections })));
    }
    return json({}, 404);
  };
  /** How many PINs were asked for. */
  return { fetch, pinsMade: () => nextPin - 1 };
}
