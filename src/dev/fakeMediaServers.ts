/** Fake mode's media servers (`VITE_FAKE_PUTIO=1 npm run dev`, spec 2.13): Jellyfin, a Plex server, plex.tv, WebDAV
 * and a folder picker, all in memory, so Settings → Media Servers, the library, the player and the welcome flow can be
 * checked by eye without a real server. The fake put.io (fakePutio.ts) sends every request for these hosts here, so
 * nothing reaches a network; every other address passes through unchanged. Dev only: main.tsx loads fakePutio.ts (and
 * so this module) only in development, so a production build has neither.
 *
 * - Jellyfin at https://jellyfin.fake.invalid, "Fake Jellyfin": Quick Connect approves after 6 s; the password is
 *   alex / fake. Arrival (resumes at 2:00), a home video, and Bluey S01E02 (Intro 0:15–0:45, Outro from 6:10) and
 *   S01E03. Every resume point is inside the 7-minute test stream.
 * - plex.tv: the PIN's code is FAKE, claimed after 6 s; the account alex-fake has "Living Room" (fake-plex-1) with a
 *   local, a remote and a relay address, all answered by one Plex server: Inside Out, a home video and Bluey S01E04
 *   (intro 0:20–0:50, credits from 6:15).
 * - WebDAV at https://dav.fake.invalid (alex / fake): Sintel with an English sidecar, and Flash Gordon S01E01.
 * - The folder picker gives "Home Videos": Big Buck Bunny (2008).mp4 and its English .vtt.
 *
 * Reports, played marks and positions live in memory and are gone after a reload; the servers' data is fixed. */
import { indexedDBHandles, type HandleStore } from "../lib/mediaServers/folders/access";
import { fakeFolder, type FakeTree } from "../lib/mediaServers/folders/fakeHandles";
import { isVideoName } from "../lib/mediaServers/folderRules";
import { JellyfinClient } from "../lib/mediaServers/jellyfin/client";
import { fakeJellyfin } from "../lib/mediaServers/jellyfin/testServer";
import { PlexServerClient } from "../lib/mediaServers/plex/client";
import { fakePlex, fakePlexTV } from "../lib/mediaServers/plex/testServer";
import { WebDAVClient } from "../lib/mediaServers/webdav/client";
import { WebDAVSource } from "../lib/mediaServers/webdav/source";
import { fakeWebDAV } from "../lib/mediaServers/webdav/testServer";

/** Found in this module only: a production build must not contain it. */
export const FAKE_MEDIA_SERVERS_MARKER = "fake-media-servers-dev-only-3b9d52";

export const FAKE_HOSTS = {
  jellyfin: "jellyfin.fake.invalid",
  plexServer: "192-168-1-20.fake-plex.invalid",
  plexRemote: "1-2-3-4.fake-plex.invalid",
  plexRelay: "relay.fake-plex.invalid",
  webdav: "dav.fake.invalid",
} as const;

const SIGN_IN_AFTER_MS = 6_000;
const USERNAME = "alex";
const PASSWORD = "fake";
const PLEX_SERVER_ID = "fake-plex-1";

const OWNED = new Set<string>([...Object.values(FAKE_HOSTS), "plex.tv"]);

/** Whether the address is one of the fake servers' (the `.invalid` hosts above, and plex.tv). */
export const ownsMediaServer = (url: URL): boolean => OWNED.has(url.hostname);

/** The clock the servers read: the one the last request came with. */
let clock: () => number = () => Date.now();
const now = () => clock();

const jellyfin = fakeJellyfin({
  name: "Fake Jellyfin", serverID: "fake-jellyfin-1", token: "fake-jellyfin-token", username: USERNAME, password: PASSWORD,
  now, quickConnectAfterMs: SIGN_IN_AFTER_MS,
  // Inside the 7-minute test stream: Arrival resumes at 2:00, Bluey S01E02 starts at the top (Skip Intro at 0:15).
  positionTicks: { "movie-1": 1_200_000_000, "ep-2": 0 },
});
const plexServerToken = "fake-plex-server-token";
const plex = fakePlex({
  token: plexServerToken, serverID: PLEX_SERVER_ID,
  // Inside the 7-minute test stream: Inside Out resumes at 2:00.
  viewOffsets: { "501": 120_000 },
  markers: {
    "704": [
      { type: "intro", startTimeOffset: 20_000, endTimeOffset: 50_000 },
      { type: "credits", startTimeOffset: 375_000, endTimeOffset: 420_000, final: true },
    ],
  },
});
const plexTV = fakePlexTV({
  username: "alex-fake", accountToken: "fake-plex-account-token", code: "FAKE", claimAfterMs: SIGN_IN_AFTER_MS, now,
  servers: [{
    name: "Living Room", serverID: PLEX_SERVER_ID, token: plexServerToken,
    connections: [
      { uri: `https://${FAKE_HOSTS.plexServer}:32400`, local: true, relay: false },
      { uri: `https://${FAKE_HOSTS.plexRemote}:32400`, local: false, relay: false },
      { uri: `https://${FAKE_HOSTS.plexRelay}:8443`, local: false, relay: true },
    ],
  }],
});
const webdav = fakeWebDAV({
  username: USERNAME, password: PASSWORD,
  files: [
    "/Movies/Sintel (2010)/Sintel (2010).mp4",
    "/Movies/Sintel (2010)/Sintel (2010).en.srt",
    "/Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4",
  ],
});

/** What reached the fakes: method, host and path (never a header or query, so no secret is kept). */
export interface FakeMediaRequest { at: number; method: string; host: string; path: string }
const log: FakeMediaRequest[] = [];

/** Playback reports and played marks, the requests a profile other than the main one must never send. */
const isReport = (path: string) => path.startsWith("/Sessions/Playing") || path.startsWith("/UserPlayedItems/")
  || path === "/:/timeline" || path === "/:/scrobble" || path === "/:/unscrobble";

/** The fake server's answer to the request; `now` is the time it's asked at. */
export async function handleMediaServer(request: Request, now: () => number): Promise<Response> {
  clock = now;
  const url = new URL(request.url);
  log.push({ at: now(), method: request.method, host: url.host, path: url.pathname });
  switch (url.hostname) {
    case "plex.tv": return plexTV.fetch(request);
    case FAKE_HOSTS.jellyfin: return jellyfin.fetch(request);
    case FAKE_HOSTS.webdav: return webdav.fetch(request);
    case FAKE_HOSTS.plexServer:
    case FAKE_HOSTS.plexRemote:
    case FAKE_HOSTS.plexRelay: return plex.fetch(request);
  }
  return new Response("Not found", { status: 404 });
}

/** For the browser console (`fakeMediaServers.reports()`): what the fakes were asked. */
export const fakeMediaLog = {
  requests: (): FakeMediaRequest[] => [...log],
  reports: (): FakeMediaRequest[] => log.filter((r) => isReport(r.path)),
  /** How many PINs plex.tv was asked for: one per Add Plex Account, StrictMode included. */
  plexPins: (): number => plexTV.pinsMade(),
};

// The fake folder

const FOLDERS_KEY = "pc.fakeFolders.v1";
const SAMPLE_PATH = "/fake-media/sample.mp4";
const VTT = [
  "WEBVTT", "",
  "00:00:01.000 --> 00:00:05.000", "Big Buck Bunny, from the fake Home Videos folder", "",
  "00:00:06.000 --> 00:00:10.000", "An English sidecar next to the video", "",
].join("\n");

const savedFolderIDs = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const saveFolderIDs = (ids: string[]) => localStorage.setItem(FOLDERS_KEY, JSON.stringify(ids));

/** "Home Videos" with the sample video (1 KB of zeros without it). Its permission starts at `prompt`, as a folder the
 * browser forgot after a reload; the picker grants it. One tree per page, so picking it again is "the same folder". */
export function homeVideosFolder(sample: Uint8Array): FakeTree {
  const tree = fakeFolder("Home Videos", { "Big Buck Bunny (2008).mp4": { bytes: sample }, "Big Buck Bunny (2008).en.vtt": VTT });
  tree.permission.state = "prompt";
  return tree;
}

/** The handle store in place of IndexedDB, which can't keep the fake handles: the ids are kept in localStorage, and
 * after a reload each one gets the fake folder made again (at `prompt`, so it needs "Allow access"). */
export function fakeHandleStore(folder: () => Promise<FakeTree>, storage = { load: savedFolderIDs, save: saveFolderIDs }): HandleStore {
  return {
    get: async (id) => (storage.load().includes(id) ? (await folder()).root : undefined),
    put: async (id) => { storage.save([...storage.load().filter((x) => x !== id), id]); },
    delete: async (id) => { storage.save(storage.load().filter((x) => x !== id)); },
    all: async () => {
      const ids = storage.load();
      if (!ids.length) return [];
      const root = (await folder()).root;
      return ids.map((id): [string, FileSystemDirectoryHandle] => [id, root]);
    },
  };
}

/** Points the servers' streams at the dev server's test media, and puts in the fake folder picker. `hasMedia`: what
 * `npm run fake:media` made (without it the player fails, which checks its error text). */
export function installFakeMediaServers(hasMedia: { hls: boolean; mp4: boolean }): void {
  const origin = window.location.origin;
  // Same origin and absolute, so hls.js still sends the server's headers (to the dev server, which ignores them).
  const hls = hasMedia.hls ? `${origin}/fake-media/bluey/index.m3u8` : `https://${FAKE_HOSTS.jellyfin}/missing.m3u8`;
  const sample = `${origin}${SAMPLE_PATH}`;
  const faked = (address: string) => { try { return ownsMediaServer(new URL(address)); } catch { return false; } };

  const jellyfinHLS = JellyfinClient.prototype.hlsURL;
  JellyfinClient.prototype.hlsURL = function (...args: Parameters<typeof jellyfinHLS>) {
    const real = jellyfinHLS.apply(this, args);
    return faked(real) ? hls : real;
  };
  const plexHLS = PlexServerClient.prototype.hlsURL;
  PlexServerClient.prototype.hlsURL = function (...args: Parameters<typeof plexHLS>) {
    const real = plexHLS.apply(this, args);
    return faked(real) ? hls : real;
  };
  if (hasMedia.mp4) {
    const fileURL = WebDAVClient.prototype.fileURL;
    WebDAVClient.prototype.fileURL = function (path: string) {
      const real = fileURL.call(this, path);
      return faked(real) && isVideoName(path) ? sample : real;
    };
    // Same origin: no sign-in to add, so the media-auth worker isn't needed.
    const stream = WebDAVSource.prototype.stream;
    WebDAVSource.prototype.stream = async function (...args: Parameters<typeof stream>) {
      const s = await stream.apply(this, args);
      if (s.type !== "file" || s.url !== sample) return s;
      const { auth: _auth, ...rest } = s;
      return rest;
    };
  }

  let tree: Promise<FakeTree> | undefined;
  const folder = () => (tree ??= sampleBytes(hasMedia.mp4).then(homeVideosFolder));
  window.showDirectoryPicker = async () => {
    const t = await folder();
    t.permission.state = "granted";
    return t.root;
  };
  Object.assign(indexedDBHandles, fakeHandleStore(folder));
  (window as unknown as { fakeMediaServers: typeof fakeMediaLog }).fakeMediaServers = fakeMediaLog;
}

async function sampleBytes(present: boolean): Promise<Uint8Array> {
  if (present) {
    try {
      const r = await fetch(SAMPLE_PATH);
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
    } catch { /* below */ }
  }
  return new Uint8Array(1024);
}
