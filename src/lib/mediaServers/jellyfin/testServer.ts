/** A Jellyfin server in memory, for tests and the dev fake mode (src/dev/fakeMediaServers.ts). Nothing shipped imports
 * it. Requests that need a sign-in answer 401 unless the `Authorization` header carries `Token="<token>"`. With
 * `quickConnectAfterMs`, a Quick Connect code counts as approved that long (by `now`) after it was asked for. */

export interface FakeJellyfinRequest { method: string; path: string; url: string; query: URLSearchParams; body?: unknown }

const MOVIES = "view-movies";
const SHOWS = "view-shows";

const video = (id: string, container: string, size: number, extra: object[] = []) => [{
  Id: id, Container: container, Size: size,
  MediaStreams: [{ Type: "Video", Index: 0, Codec: "h264" }, { Type: "Audio", Index: 1, Codec: "aac", Language: "eng" }, ...extra],
}];

function library() {
  return [
    {
      parent: MOVIES, Id: "movie-1", Name: "Arrival", Type: "Movie", ProviderIds: { Tmdb: "329865", Imdb: "tt2543164" },
      Path: "/media/Movies/Arrival (2016)/Arrival (2016).mkv", RunTimeTicks: 6_960_000_000, DateCreated: "2026-11-01T10:00:00.0000000Z",
      MediaSources: video("movie-1", "mkv", 2_100_000_000), UserData: { PlaybackPositionTicks: 0, Played: false },
    },
    {
      parent: MOVIES, Id: "movie-2", Name: "Home Video", Type: "Movie", RunTimeTicks: 1_200_000_000, DateCreated: "2026-11-02T10:00:00.0000000Z",
      MediaSources: video("movie-2", "mp4", 300_000_000), UserData: { PlaybackPositionTicks: 0, Played: false },
    },
    { parent: SHOWS, Id: "series-1", Name: "Bluey", Type: "Series", ProviderIds: { Tmdb: "82728" } },
    {
      parent: SHOWS, Id: "ep-2", Name: "Hospital", Type: "Episode", SeriesId: "series-1", SeriesName: "Bluey", ParentIndexNumber: 1, IndexNumber: 2,
      Path: "/media/Shows/Bluey/Season 01/Bluey S01E02.mkv", RunTimeTicks: 4_200_000_000, DateCreated: "2026-11-03T10:00:00.0000000Z",
      MediaSources: video("ep-2", "mkv", 150_000_000, [{ Type: "Subtitle", Index: 2, Codec: "srt", Language: "eng", DisplayTitle: "English - SRT - External", IsExternal: true, IsTextSubtitleStream: true, IsForced: false, IsHearingImpaired: false }]),
      UserData: { PlaybackPositionTicks: 6_150_000_000, Played: false, LastPlayedDate: "2026-11-20T20:00:00.0000000Z" },
    },
    {
      parent: SHOWS, Id: "ep-3", Name: "Keepy Uppy", Type: "Episode", SeriesId: "series-1", SeriesName: "Bluey", ParentIndexNumber: 1, IndexNumber: 3,
      Path: "/media/Shows/Bluey/Season 01/Bluey S01E03.mkv", RunTimeTicks: 4_200_000_000, DateCreated: "2026-11-03T10:00:00.0000000Z",
      MediaSources: video("ep-3", "mkv", 150_000_000), UserData: { PlaybackPositionTicks: 0, Played: false },
    },
  ];
}

const SEGMENTS: Record<string, { Type: string; StartTicks: number; EndTicks: number }[]> = {
  "ep-2": [{ Type: "Intro", StartTicks: 150_000_000, EndTicks: 450_000_000 }, { Type: "Outro", StartTicks: 3_700_000_000, EndTicks: 4_200_000_000 }],
};

const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello\n";

export function fakeJellyfin(o: {
  token?: string; name?: string; serverID?: string; password?: string;
  /** Checked by the password sign-in when given (any name passes otherwise). */
  username?: string;
  now?: () => number;
  /** How long after Initiate the code counts as approved (0, the default: at once). */
  quickConnectAfterMs?: number;
  /** Resume points in place of the defaults, in ticks, by item id. */
  positionTicks?: Record<string, number>;
} = {}) {
  const token = o.token ?? "T";
  const serverID = o.serverID ?? "s1";
  const now = o.now ?? (() => Date.now());
  const items = library();
  for (const [id, ticks] of Object.entries(o.positionTicks ?? {})) {
    const item = items.find((i) => i.Id === id);
    if (item?.UserData) item.UserData.PlaybackPositionTicks = ticks;
  }
  const requests: FakeJellyfinRequest[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  const auth = { AccessToken: token, User: { Id: "u1", Name: o.username ?? "alex", ServerId: serverID }, ServerId: serverID };
  let quickConnectStarted: number | undefined;
  const approved = (secret: unknown) => secret === "quick-secret"
    && (!o.quickConnectAfterMs || (quickConnectStarted !== undefined && now() >= quickConnectStarted + o.quickConnectAfterMs));
  const shown = (i: (typeof items)[number]) => {
    const { parent: _parent, ...rest } = i;
    return rest;
  };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input as string, init);
    const url = new URL(req.url);
    const path = url.pathname;
    const text = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
    let body: unknown;
    try { body = text ? JSON.parse(text) : undefined; } catch { body = text; }
    requests.push({ method: req.method, path, url: req.url, query: url.searchParams, body });

    if (path === "/System/Info/Public") return json({ ServerName: o.name ?? "Home", Id: serverID, Version: "10.10.3" });
    if (path === "/QuickConnect/Enabled") return json(true);
    if (path === "/QuickConnect/Initiate") { quickConnectStarted = now(); return json({ Secret: "quick-secret", Code: "123456" }); }
    if (path === "/QuickConnect/Connect") return json({ Authenticated: approved(url.searchParams.get("secret")) });
    if (path === "/Users/AuthenticateWithQuickConnect") return approved((body as { Secret?: string })?.Secret) ? json(auth) : json({}, 401);
    if (path === "/Users/AuthenticateByName") {
      const b = body as { Username?: string; Pw?: string } | undefined;
      const nameOK = o.username === undefined || b?.Username === o.username;
      return nameOK && b?.Pw === (o.password ?? "pw") ? json(auth) : json({}, 401);
    }

    if (!(req.headers.get("authorization") ?? "").includes(`Token="${token}"`)) return json({}, 401);

    if (path === "/Sessions/Logout") return new Response(null, { status: 204 });
    if (path === "/UserViews") {
      return json({ Items: [{ Id: MOVIES, Name: "Movies", CollectionType: "movies" }, { Id: SHOWS, Name: "Shows", CollectionType: "tvshows" }, { Id: "view-music", Name: "Music", CollectionType: "music" }] });
    }
    if (path === "/Items") {
      const types = (url.searchParams.get("includeItemTypes") ?? "").split(",");
      const all = items.filter((i) => i.parent === url.searchParams.get("parentId") && types.includes(i.Type)).map(shown);
      const start = Number(url.searchParams.get("startIndex") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 500);
      return json({ Items: all.slice(start, start + limit), TotalRecordCount: all.length });
    }
    let m = /^\/Items\/([^/]+)$/.exec(path);
    if (m) {
      const item = items.find((i) => i.Id === decodeURIComponent(m![1]!));
      return item ? json(shown(item)) : json({}, 404);
    }
    m = /^\/MediaSegments\/([^/]+)$/.exec(path);
    if (m) {
      const segments = SEGMENTS[decodeURIComponent(m[1]!)];
      if (!segments) return json({}, 404);
      const types = url.searchParams.getAll("includeSegmentTypes");
      return json({ Items: segments.filter((s) => types.length === 0 || types.includes(s.Type)) });
    }
    if (path === "/Sessions/Playing" || path === "/Sessions/Playing/Progress" || path === "/Sessions/Playing/Stopped") {
      const b = body as { ItemId?: string; PositionTicks?: number };
      const item = items.find((i) => i.Id === b?.ItemId);
      if (item?.UserData && typeof b.PositionTicks === "number") item.UserData.PlaybackPositionTicks = b.PositionTicks;
      return new Response(null, { status: 204 });
    }
    m = /^\/UserPlayedItems\/([^/]+)$/.exec(path);
    if (m) {
      const item = items.find((i) => i.Id === decodeURIComponent(m![1]!));
      if (!item?.UserData) return json({}, 404);
      item.UserData.Played = req.method === "POST";
      return json(item.UserData);
    }
    m = /^\/Videos\/([^/]+)\/([^/]+)\/Subtitles\/(\d+)\/0\/Stream\.vtt$/.exec(path);
    if (m) return new Response(VTT, { headers: { "content-type": "text/vtt" } });
    m = /^\/Videos\/([^/]+)\/stream$/.exec(path);
    if (m) {
      const bytes = new Uint8Array(1024);
      return req.headers.has("range") ? new Response(bytes.slice(0, 16), { status: 206 }) : new Response(bytes);
    }
    return json({}, 404);
  };
  return { fetch, requests };
}
