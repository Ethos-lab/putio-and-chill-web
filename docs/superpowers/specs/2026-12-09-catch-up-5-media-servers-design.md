# Web catch-up, part 5: media servers and the welcome flow — design

Date: 2026-12-09 · Status: written without the user (they approved the five-part scope and said "do all, don't
ask"); the decisions made here are listed in section 9.

## Where this fits

Part 5 is the last of the five-part catch-up:

- part 1: sources and Get;
- part 2: profiles, Kids and the PIN;
- part 3: the player;
- part 4: discovery.

It brings native builds 50–51 to the web:

- **More libraries.** Jellyfin, Plex, WebDAV servers and folders on this computer play next to put.io.
- **put.io is optional.** Someone with only a Plex or Jellyfin server can use the app.
- **The Get gate.** Get & Watch, Versions, Get season, episode Get, Choose a Version and Smart Get show only while
  they can work.
- **The welcome flow.** A poster wall, then "Where are your movies?" with one card per kind of library.

It also closes two notes left by part 3:

- **The credits tracker:**
  - a generation counter, so a stale ask can't write after a restart;
  - the server's credits start is kept across a restart for the same item;
  - `isHolding` becomes something React can subscribe to.
- **Server markers.** Jellyfin and Plex intro and credits markers plug into part 3's `MarkerSource`.

Apple-only features stay out: AirPlay, tvOS, Duo, widgets and Ask Chill.

The native code this part follows (`chill-ipad`, read-only):

- **Specs:** `docs/superpowers/specs/2026-11-04-media-servers-design.md`, `2026-11-05-welcome-flow-design.md`.
- **`AMDBCore/Sources/AMDBKit/MediaServers/`:**
  - the model: `MediaSource.swift`, `SourceID.swift`, `EntrySource.swift`, `ServerAddress.swift`;
  - the registry: `SourceRegistry.swift` (where credentials live);
  - Jellyfin: `JellyfinSignIn.swift`, `JellyfinSource.swift`;
  - Plex: `PlexSignIn.swift`, `PlexSource.swift` (`PlexConnector`);
  - WebDAV: `WebDAVSource.swift`, `WebDAVSetup.swift`;
  - folders: `FolderSource.swift`, `FolderRules.swift`, `SidecarSubtitles.swift`.
- **`AMDBCore/Sources/AMDBCore/`:** `Jellyfin/JellyfinClient.swift` and `JellyfinModels.swift`,
  `Plex/PlexClient.swift` and `PlexModels.swift`, `WebDAV/WebDAVClient.swift`.
- **`AMDBKit/LibraryChoices.swift`**, and `LibraryIndex+Positions.swift` (`noteSourceProgress`,
  `freshResumeSeconds`).
- **The screens:** `App/iOS/Settings/MediaServersView.swift`, `AddJellyfinView.swift`, `AddPlexView.swift`,
  `AddWebDAVView.swift`, `AddFolderFlow.swift`; `App/iOS/Onboarding/WelcomeFlow.swift`; `App/SharedUI/PosterWall.swift`,
  `PlexServerText.swift`, `WebDAVFormText.swift`.
- **Their tests:** `JellyfinClientTests`, `PlexClientTests`, `WebDAVClientTests`, `JellyfinSourceTests`,
  `PlexSourceTests`, `PlexPlaybackTests`, `WebDAVSourceTests`, `FolderSourceTests`, `SourceRegistryTests`,
  `LibraryChoicesTests`.

"As native" means the native code is the reference and the web behaves the same.

## 1. What native does

**Libraries.** A library source is put.io, one Jellyfin server, one Plex Media Server, one WebDAV server or one
folder. Each one:

- reads its whole library (`library()`);
- can say a read was incomplete (`libraryRead().complete`), so a walk that stopped at a limit doesn't make videos
  look gone;
- gives a playback URL (the original file, or an HLS transcode);
- reads and reports watch state;
- lists subtitles;
- may know intro and credits markers.

The library merges every source. Entries from sources other than put.io have stable negative ids: the first 8 bytes
of SHA-256 of a key, with the top bit set. The keys are:

- `jf:<serverID>:<itemID>`;
- `px:<serverID>:<ratingKey>`;
- `dav:<id>:<path>`;
- `dir:<id>:<NFC relative path>`.

put.io ids are never negative, so the two kinds never collide.

**Jellyfin.**

- **Adding a server.**
  - The address is normalized. Without a scheme, a home-network host gets `http://` and anything else gets `https://`.
  - Plain `http://` is allowed only on the home network.
  - Then `System/Info/Public` gives the server's name.
  - Sign-in is either the password (`Users/AuthenticateByName`) or Quick Connect. Quick Connect asks for a code, polls
    every 3 s for up to 5 minutes, and tolerates 3 failed polls in a row.
- **Requests** carry `Authorization: MediaBrowser Client="Putio and Chill", Device=…, DeviceId=…, Version=…,
  Token=…`.
- **The library.**
  - `UserViews`, keeping `movies` and `tvshows` libraries.
  - Then `Items`, 500 a page, with `ProviderIds`, `MediaSources`, `DateCreated` and `Path`.
  - Movies and episodes carry TMDB ids (an episode's id comes from its series).
  - The server's watch state comes along: the position, played, and last played.
- **Playback.**
  - The original file is `Videos/<id>/stream?static=true`.
  - The transcode is HLS `master.m3u8` with H.264/AAC and a play session id.
  - The reports are `Sessions/Playing`, `/Progress` and `/Stopped`, plus `UserPlayedItems`.
- **Markers.** `MediaSegments` (10.10 and later; a 404 means none) gives `Intro` and `Outro`.
- **Removing a server** signs this device out of it (`Sessions/Logout`), best effort.

**Plex.**

- **Signing in.** A 4-character PIN is entered at plex.tv/link. The app polls every 2 s for up to 10 minutes. A 404
  means the PIN expired. Then it reads `user` and `resources` (servers only, with `includeHttps=1&includeRelay=1`).
- **Each server** has its own access token. Its addresses are tried in this order:
  - local, then remote, then relay;
  - within each, https (including `*.plex.direct`) first;
  - plain http only on the local network.
- **The token goes only to an address that proved who it is.**
  - A tokenless `GET /identity` must answer with the server's `machineIdentifier`.
  - A plain-http address proves itself again after 10 minutes.
- **The address in use is remembered.** A failed request picks another address and retries once. A read from a
  worse address probes better ones in the background.
- **The library.**
  - `library/sections`, keeping movie and show sections.
  - Then `all`, 500 a page, with `includeGuids=1`; TMDB ids come from `tmdb://` guids.
  - The watch state comes from `viewOffset`, `viewCount` and `lastViewedAt`.
- **The account's server list** is read again from plex.tv once a day.
- **Hiding a server** keeps it listed but out of the library.
- **Playback.**
  - The original file is `Part.key`.
  - The transcode is `video/:/transcode/universal/start.m3u8`:
    - Apple's profile (H.264/AAC in MPEG-TS, 8-bit);
    - H.264 is copied;
    - Plex's relay is capped at 2 Mbps and 720p, and never offers the original.
- **Reports.**
  - `:/timeline` for playing, paused and stopped.
  - `:/scrobble` once per play. It is skipped when a timeline already passed 90%, because Plex counts every scrobble
    as another view.
  - Stopping ends the transcode.
- **Markers.** `metadata?includeMarkers=1` gives `intro` and `credits` markers.

**WebDAV.**

- **The listing.** `PROPFIND` with `Depth: 1`, signed in with HTTP Basic.
- **The walk.** Breadth first, at most 6 folders deep, 20 000 videos, 5 000 listings and 120 s, 4 listings at a
  time.
  - The top folder must answer within 15 s.
  - Below it, a folder that fails is passed over, and the read is then incomplete.
  - Hidden files and folders are skipped, and so are `@eaDir`, `#recycle` and put.io's skipped folders (Sample,
    Subs…).
- **Subtitles.** `.srt` and `.vtt` files next to a video are its subtitles (`SidecarSubtitles`).
- **Watch state** stays on the device and in the profile.
- **No transcoding.** The built-in player plays what Apple's can't.

**Folders.** Files-app folders, read through bookmarks, with the same walk rules (100 000 files visited at most).
Adding a folder that is already in the library, or that holds one, is refused.

**Credentials.**

- Jellyfin and Plex tokens, and WebDAV passwords, live in the keychain on this device only
  (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, never synchronized).
- Server lists live in the app's local store.
- None of them is in the profile file or in iCloud.

**put.io optional.**

- With put.io connected, everything is as before.
- Without it, the app browses as one person (the main profile's copy without put.io's files, or defaults).
- Signing out of put.io keeps Plex playable.

**The Get gate.** `canGet` means put.io is connected, `search-sources.json` was read from it, and at least one
source is on.

- **Only then** do these show:
  - Get & Watch, Get Whole Season, Versions / Choose Version;
  - the player's Get Next Episode;
  - Settings → Smart Get.
- **Settings → Sources** shows whenever put.io is connected.
- **put.io-only actions touch only put.io copies.** These are Make Room, Keep one version, "In put.io" marks,
  Files, Trash, Downloads and Delete from put.io.
- **Play** uses the copy watched last, across every library.

**Watch state.**

- put.io positions go to put.io (main profile).
- Jellyfin and Plex positions and watched marks go to the server.
- WebDAV and folder positions stay on the device and in the profile.
- Before playing, the source's position is read, for 2 s at most. Its values merge in with `noteSourceProgress`
  (newest wins; the server's last-played date is the time).

**Welcome flow (build 51).**

- **Welcome screen.** A drifting wall of trending posters (static with Reduce Motion), the wordmark, "Your movies
  and shows, from everywhere." and "Get started".
- **"Where are your movies?"** The subtitle reads "Add as many as you like. You can change them later in Settings →
  Media Servers.", followed by one card per kind:

| Card | Line |
|---|---|
| put.io | Cloud downloads |
| Plex | Your Plex servers |
| Jellyfin | Your Jellyfin server |
| WebDAV | A NAS or computer |
| Folder | Files, SMB, USB, iCloud |

- **Card states.**
  - An added card shows a check and the account name, the server name, or "2 servers" / "3 folders".
  - put.io and Plex are one account each.
  - Jellyfin, WebDAV and Folder add another each time.
- **The bottom button** reads "Start watching" with a library, else "Just browse for now". Either sets `onboarded`.
- **Who sees it.** It shows while `amdb.onboarded` is false. Existing users never see it.

## 2. The web design

### 2.1 Reach: the browser talks to the servers itself

The web app runs on an https origin. Three facts decide what it can reach:

1. **A Cloudflare function can't reach a home network.** Almost every Jellyfin, Plex and NAS sits on one.
2. **A proxy to user-typed hosts is an open proxy.**
   - Part 1's rule stands: the proxy only reaches hosts in the account's own `search-sources.json`.
   - Streaming video through a Pages Function would also put gigabytes through it.
3. **An https page can't load plain-http addresses (mixed content).**
   - Chromium (Chrome 142 and later; Edge) has one exception, Local Network Access. A request to a private IP
     literal or a `.local` name may go out over http after the person allows "Access other devices on your local
     network".
   - Safari and Firefox have no such exception today.

**Decision: no proxy for media servers.**

- Every request goes from the browser straight to the server.
- No new Pages Function route and no proxy target are added.
- Credentials never pass through Putio & Chill's servers.

`src/lib/mediaServers/serverAddress.ts` ports `ServerAddress.normalize` and `isLocal` unchanged. It adds
`reachOf(url, page, localNetworkAccess)`:

| The address | The page is http (dev server, `localhost`) | The page is https |
|---|---|---|
| `https://…` (also `*.plex.direct`) | `direct` | `direct` |
| `http://` private IP literal or `*.local` | `direct` | `localNetwork` in Chromium with Local Network Access, else `blocked` |
| `http://` any other name (a single-label `nas`, a public name) | `direct` (the home-network rule still applies) | `blocked` |

- **Detecting Local Network Access.**
  - `navigator.permissions.query({ name: "local-network-access" })` resolves, or `"targetAddressSpace"` is in
    `Request.prototype`.
  - Either one means the browser has it. A rejection means it doesn't.
- **A `localNetwork` address works with a note.** It is allowed, and the add dialog says: "This browser will ask to
  let Putio & Chill reach devices on your network. Allow it."
- **A `blocked` address is refused** with: "This browser can't reach http:// addresses from a secure page. Use the
  server's https:// address."
- **`fetch` calls to a `localNetwork` address** pass `targetAddressSpace: "local"`. The option is ignored where
  unknown.

**What each kind needs from the server:**

- **Jellyfin** sends CORS by default. `CorsHosts` defaults to `*`, with any header and any method; ASP.NET echoes the
  requested headers on a preflight, so `Authorization` is allowed.
- **Plex Media Server** answers `Access-Control-Allow-Origin: *` and allows preflights. Every server also has an
  https address under `plex.direct` for its LAN IP, so Plex works from the https site in every browser.
  - Chromium shows its local-network prompt for those.
  - A router with DNS-rebinding protection can block `plex.direct` names. Then only the remote and relay addresses
    work. Settings shows how the server is reached ("Local", "Remote", "Relay").
- **plex.tv's API** allows browser requests from any origin (browser-side Plex sign-in libraries use it).
- **WebDAV servers usually don't send CORS.** The browser can only list a server that allows this site to send
  `PROPFIND` with `Authorization` and `Depth`.
  - The add dialog tests this and explains a failure.
  - Settings → Media Servers links to a short note in `docs/FEATURES.md` with examples (rclone `--allow-origin`,
    nginx and Apache `Header` lines).
- **Folders** need the File System Access API (`showDirectoryPicker`). That means Chrome, Edge and other Chromium
  browsers on a computer. Safari and Firefox have no way to keep access to a folder.

`fetch` can't tell a refused CORS preflight from a server that is off: both are a `TypeError`. The app says so plainly
(section 5).

### 2.2 Credentials

Native keeps tokens and passwords in the keychain, on the device only. It keeps the server lists in the local store,
and never puts them in the profile file. The web keeps them in this browser:

| Key | What | Notes |
|---|---|---|
| `pc.mediaServers.v1` | Jellyfin servers, the Plex account and its servers, WebDAV servers, folder records | Names, addresses, user names, ids. No secrets. |
| `pc.mediaServerSecrets.v1` | `{ "jellyfin.<serverID>": token, "plex.account": token, "plex.<serverID>": token, "webdav.<id>": password }` | Native's keychain account names. |
| `pc.deviceID.v1` | A UUID made once | Jellyfin's `DeviceId`, Plex's `X-Plex-Client-Identifier` |
| IndexedDB `pc-folders` / `handles` | Folder handles by folder id | Handles can't go in localStorage |

The rules:

- **Never in the profile file.** Nothing of a media server is written to "Putio & Chill Profiles". The servers belong
  to this browser, as native's belong to the device.
- **Never in a URL.**
  - Jellyfin's `ApiKey`, Plex's `X-Plex-Token` and a WebDAV `user:pass@` are never put in a URL.
  - Every request sends them as headers: `Authorization: MediaBrowser … Token="…"`, `X-Plex-Token`,
    `Authorization: Basic …`.
  - hls.js sets them on each playlist and segment request (`xhrSetup`).
  - A plain `<video src>` can't send headers. For a WebDAV server with a password, a small service worker adds the
    header (2.6).
- **Never logged, never in an error, never in a query key.**
  - Errors carry the service and the HTTP status only.
  - TanStack Query keys use server ids, never tokens.
  - The fake mode's console line names no secret.
- **Kept across a put.io sign-out.** They are this browser's, not the put.io account's. Removing a server (or a
  browser's site data) forgets them.
- **The Jellyfin password is never stored.** Only the access token from the sign-in is kept, as native.
  - Removing the server also calls `Sessions/Logout`, best effort.
- **WebDAV passwords must be stored**, because Basic auth sends one with every request, as native's keychain does.
- **Plex.** The account token is used only with plex.tv. Each server's own `accessToken` is used with that server
  only.
- **Plex tokens are not revoked on removal**, as native: "The tokens are deleted on this device only; they are not
  revoked on plex.tv."
- **XSS.** localStorage is readable by any script on the origin, which is the same exposure as today's put.io token.
  The app has no third-party scripts, and its strict-CSP posture is unchanged by this part.

### 2.3 Ids and the profile file

**Native's ids don't fit a JavaScript number.** A media-server entry's id is a 64-bit value near −2⁶³. JavaScript
numbers are exact only to 2⁵³.

**This is a bug today.** Part 2's profile reader:

- skips map keys that aren't safe integers. A native media-server position, hidden card or subtitle pick read by the
  web is dropped, and gone from the file after the web's next save;
- reads a watch-log `fileID` that big as a rounded double, and writes the rounded digits back.

Native has written such ids since build 50, so part 5 fixes this before anything else (Task 1).

- **`src/lib/mediaServers/sourceID.ts`:**
  - `nativeSourceID(key)` is native's `SourceID.stable`: SHA-256 through `crypto.subtle`, the first 8 bytes
    big-endian, the top bit set, read as a signed 64-bit `bigint`, with −2⁶³ moved up by one.
  - `webIDOf(native)` is `Number(native >> 11n)`: an exact negative safe integer, made from the native id alone and
    never 0.
  - A web media-server entry's `id` is `webIDOf(nativeSourceID(key))`.
  - `isPutioID(id)` is `id >= 0`.
- **`src/lib/mediaServers/sourceKeys.ts`** keeps `webID → native digits` in `pc.sourceKeys.v1`.
  - It learns from every source entry the library reads, and from every big id a profile file holds.
  - It is never cleared: it holds no personal data, only hashes of server item keys.
  - `fileKey(id)` gives the native digits for a web id (or `String(id)` for put.io and unknown ids).
- **`profileJSON.ts` reads big whole numbers exactly.**
  - `parseJSONKeepingIDs(text)` wraps every integer literal outside the safe range (outside strings) before
    `JSON.parse`, and turns it into a `BigID { digits }`.
  - `canonicalJSON` writes a `BigID` as its digits.
- **The profile boundary converts both ways.**
  - Decoding turns map keys and `fileID`s that are native media-server ids into web ids, and remembers the pair.
  - Encoding turns them back through `sourceKeys.fileKey`.
  - Everything inside the app (library, logs, subtitle picks) uses web ids.
  - A file read and written again by the web is byte-identical. A test pins this with a fixture made the way native
    writes one.

WebDAV and folder ids are made from ids created when the server or folder is added. They differ between devices,
as on native. Jellyfin and Plex ids match across devices, so their positions follow the person through the profile.

### 2.4 The model

`src/lib/mediaServers/types.ts` ports `MediaSource.swift` and `EntrySource.swift`:

```ts
export type SourceKind = "putio" | "jellyfin" | "plex" | "webdav" | "folder";
/** "putio", "jf:<serverID>", "px:<serverID>", "dav:<id>", "dir:<id>" (native SourceKey as text). */
export type SourceKey = string;
export type EntrySource =
  | { kind: "jellyfin"; serverID: string; itemID: string; mediaSourceID?: string; container?: string; videoCodec?: string; audioCodec?: string; fileKey: string }
  | { kind: "plex"; serverID: string; ratingKey: string; partKey?: string; container?: string; videoCodec?: string; audioCodec?: string; fileKey: string }
  | { kind: "webdav"; sourceID: string; path: string; subtitles?: string[]; fileKey: string }
  | { kind: "folder"; sourceID: string; relativePath: string; subtitles?: string[]; fileKey: string };
export interface SourceProgress { seconds: number; played: boolean; lastPlayedAt?: number }
export interface KnownMatch { tmdbID: number; kind: "movie" | "tv"; season?: number; episode?: number }
export interface SourceItem { entry: LibraryEntry; known?: KnownMatch; progress?: SourceProgress }
export interface SourceLibrary { items: SourceItem[]; complete: boolean }
export type PlaybackReport =
  | { type: "started"; seconds: number }
  | { type: "progress"; seconds: number; paused: boolean }
  | { type: "stopped"; seconds: number }
  | { type: "played" };
export interface SourceSubtitle { id: string; language?: string; title: string; forced: boolean; sdh: boolean; embedded: boolean }
export interface MediaSource extends MarkerSource {
  readonly key: SourceKey; readonly kind: Exclude<SourceKind, "putio">; readonly displayName: string;
  readonly canTranscode: boolean;
  libraryRead(signal: AbortSignal): Promise<SourceLibrary>;
  stream(entry: LibraryEntry): Promise<PlayStream>;
  position(entry: LibraryEntry, signal: AbortSignal): Promise<SourceProgress | undefined>;
  report(event: PlaybackReport, entry: LibraryEntry): Promise<void>;   // never rejects
  subtitles(entry: LibraryEntry): Promise<SourceSubtitle[]>;
  subtitleText(entry: LibraryEntry, id: string): Promise<string>;
  rangeRead(entry: LibraryEntry): Promise<ChapterAccess | undefined>; // { originalURL, fetch } for part 3's fileChapters
}
```

- **`LibraryEntry` gains `source?: EntrySource`.** Without one, the entry is put.io's.
- **`fileKey`** holds the native decimal id.
- **`PlayStream`** is `{ type: "hls"; url; headers }` or `{ type: "file"; url; auth?: MediaAuthRule; release? }`
  (2.6).
- **`MarkerSource`** (part 3) is unchanged: `canHaveMarkers`, `introRange(itemID)`, `creditsStart(itemID)`.
  - Its item id is the source's own item: Jellyfin's `itemID`, Plex's `ratingKey`.
  - A new helper in `markers.ts`, `sharedMarkers(load)`, makes one request per item for both answers. Plex's
    metadata request and Jellyfin's `MediaSegments` carry both. It keeps the last 20 items.

### 2.5 The sources

Each client takes an injected `fetch`, so tests never touch the network. They share `src/lib/mediaServers/http.ts`:

- `requestJSON(fetchImpl, url, init, service, timeoutMs)` returns parsed JSON.
- It rejects with `HttpError(service, status)`, `ReachError(service)` (network or CORS) or `TimeoutError(service)`.
- None of them carries a URL or a header.

**Jellyfin** (`jellyfin/client.ts`, `signIn.ts`, `source.ts`) is a straight port:

- the same paths, fields, paging (500), date parsing (6–7 fraction digits), tick math (10⁷ per second), header and
  lenient decoding;
- `master.m3u8` gets `videoCodec=h264&audioCodec=aac&playSessionId=…&mediaSourceId=…`, and the token never goes in
  the URL;
- the source keeps one play session id per item while it plays, as native's `PlaySessions`;
- the reach timeout is 8 s.

**Plex** (`plex/client.ts`, `connector.ts`, `signIn.ts`, `source.ts`) is a port with three web changes:

1. **The web's own headers.**
   - `X-Plex-Product: Putio and Chill`, `X-Plex-Platform: Web`, `X-Plex-Device-Name: Web browser`,
     `X-Plex-Client-Identifier: <deviceID>`, `X-Plex-Version`.
   - `Accept: application/json` on every request.
   - The transcode URL keeps native's query (`X-Plex-Platform=iOS`, Apple's profile, which gives H.264/AAC MPEG-TS
     that hls.js plays). Its token goes in the `X-Plex-Token` header.
2. **Addresses filtered by reach.** `preferredConnections` runs first, then addresses whose `reachOf` is `blocked`
   are dropped. On the https site, Safari and Firefox never try a plain-http local address; Chromium may (as
   `localNetwork`).
3. **No original-file playback** (2.6). Playback is always the HLS transcode, with H.264 copied.

- **The connector** is a port of `PlexConnector`:
  - the order;
  - the tokenless `identity` check before any token is sent, for an address not yet trusted. A remembered https
    address is trusted without it (native's `isTrusted`): TLS binds its name to the server. Plain http is trusted only
    for 10 minutes after a check;
  - plain-http re-verification after 10 minutes;
  - a 5 s probe timeout;
  - repick-and-retry once;
  - the background upgrade.
- **The account's server list** is read again from plex.tv after 24 h (`pc.mediaServers.v1` keeps
  `plexCheckedAt`). An empty answer never wipes known servers.
- **The library read times out** after 8 s, as native.

**WebDAV** (`webdav/client.ts`, `source.ts`):

- **`PROPFIND`, `Depth: 1`**, with native's request body.
- **The parser.** Vitest runs in node, which has no `DOMParser`, so `parseMultistatus` is a small tokenizer. It
  reads `response`, `href`, `propstat`/`status`, `resourcetype`/`collection` and `getcontentlength` under any
  namespace prefix. It decodes hrefs, cuts off the server's base path, and drops the folder itself and non-2xx
  propstats.
- **The walk** keeps native's limits: depth 6, 20 000 videos, 5 000 listings, 120 s, 4 at a time, 15 s for the top
  folder. A folder that fails below the top makes the read incomplete.
- **Subtitles.** Sidecar files come from the same listing (`sidecarSubtitles.ts`, a port).
  - Language names map to codes through `Intl.DisplayNames`. English names of ISO 639-1 codes, plus "farsi".
  - The subtitle text is read with the same `Authorization` and capped at 5 MiB, as native.
- **The id** is `dav:<id>:<decoded path>`.
- **Normalizing the address** strips a user name and password typed into it, as native.

**Folders** (`folders/access.ts`, `source.ts`):

- **Adding one.** `showDirectoryPicker({ mode: "read", id: "pc-folder" })` returns a handle. It is kept in IndexedDB
  under a new folder id (a UUID).
- **Duplicates are refused.** A handle that `isSameEntry` an added one, or that sits inside one (`added.resolve(new)`
  isn't null), is "This folder is already in your library." One that holds an added one is "A folder inside this
  one is already in your library. Remove it first, then add this one."
- **Reading.**
  - The read asks `queryPermission({ mode: "read" })`.
  - `"granted"`: the folder is walked. Native's rules apply, with at most 100 000 entries visited and a 60 s budget
    from the start of the walk (native's `scanBudget`). Past it, what was found is kept and the read is incomplete.
  - `"prompt"`: the folder isn't read, its last entries stay, and Settings → Media Servers shows "Allow access".
    `requestPermission` needs a click, and Chrome may also offer "Allow on every visit".
- **The id** is `dir:<id>:<NFC relative path>`. A file opens by its path as stored.
- **Playing.** `URL.createObjectURL(file)`, revoked when the player closes.
- **Subtitles.** Sidecar files are read with `file.text()`.
- **Chapters.** `File.slice` reads the bytes, so part 3's chapter readers work on local files too.

**Which kinds this browser offers.** `folderAccessSupported()` is `"showDirectoryPicker" in window`. Without it:

- the welcome flow leaves the Folder card out (as native does on Apple TV);
- Settings explains: "Folders need Chrome or Edge on a computer. Other browsers can't keep access to a folder."

### 2.6 Playback

Part 3's player (`src/pages/Player.tsx`, lazy) gets a `PlaySource` for the entry it opens
(`src/lib/player/playSource.ts`):

| Kind | What the `<video>` gets | Auth |
|---|---|---|
| put.io | `putio.hlsURL(id)` through hls.js, or Safari's own HLS (unchanged) | put.io's own (unchanged) |
| Jellyfin | `master.m3u8` through hls.js | `Authorization: MediaBrowser … Token` header on every request |
| Plex | `start.m3u8` through hls.js (relay: 2 Mbps / 720p) | `X-Plex-Token` header on every request |
| WebDAV | The file's URL as `src` | none, or `Authorization: Basic` added by the media-auth service worker |
| Folder | `blob:` URL of the file | none |

- **hls.js is required for Jellyfin and Plex.**
  - Safari's own HLS can't send headers, so it isn't used for them.
  - hls.js runs on MediaSource or ManagedMediaSource: desktop browsers, iPadOS, and iPhone Safari 17.1 and later.
  - Without either: "This browser can't play from Jellyfin." (or Plex).
- **Original files from Jellyfin and Plex aren't offered.**
  - Their HLS already copies H.264 (Plex's `directStream=1`; Jellyfin copies streams that match the requested
    codecs), so the picture isn't re-encoded when it doesn't need to be.
  - A `<video src>` of the original would need the token in the URL.
- **The media-auth service worker** (`public/media-auth-sw.js`, about 40 lines, plain JS) handles WebDAV with a
  password.
  - Its rules live in memory only: `{ prefix, name, value, until }`. The prefix is the server's address with a
    trailing `/`.
  - The page registers it at scope `/` the first time such a video plays (`src/lib/mediaServers/mediaAuth.ts`). It
    posts the rule for 6 hours and posts it again every 20 s while playing, since a stopped worker forgets.
  - On a media error the page posts once more and retries once.
  - The worker adds the header only to requests that start with a live rule's prefix. It sends them as CORS with
    `credentials: "omit"` and passes `Range` through.
  - Everything else goes to the network untouched. The worker never caches and never logs.
  - A cross-origin redirect drops `Authorization` by the Fetch rules.
  - The player's close clears the rule.
  - A browser without service workers (Firefox private windows, for one) gets "This browser can't sign in to this
    WebDAV server for video. Try Chrome, Edge or Safari, or allow reading without a password on your home network."
- **No transcoding for plain files.** A WebDAV or folder video plays only if the browser can: MP4/M4V/MOV
  (H.264/AAC; HEVC where the browser has it), WebM, and Matroska in Chromium for common codecs.
  - A media error says: "This file's format doesn't play in a browser. Plex and Jellyfin convert videos; plain files
    play only in formats the browser knows, like MP4."
  - The player does not guess before trying.
- **Positions and reports.**
  - put.io is unchanged: `positionSync`, the main profile only.
  - Jellyfin and Plex:
    - `started` on the first `playing`;
    - `progress` with each 10 s save (paused or not);
    - `stopped` on close and `pagehide` (`fetch(…, { keepalive: true })`);
    - `played` when the watched point is reached, once per play.
  - Every source also notes positions in the library, as today. Their positions are never `pending` (nothing goes
    to put.io).
  - WebDAV and folders only note them in the library.
  - Another profile reports nothing to a server: the server keeps the main profile's watch state, as native's
    `followsSharedWatchState`.
- **Resume.**
  - Before playing, a Jellyfin or Plex entry's server position is read within `PLAYER_TIMEOUT_MS` (2 s), main
    profile only.
  - `library.noteSourceProgress` merges it as native: newest wins, and the server's `lastPlayedAt` is the time.
  - Then part 3's copy rule (`resumeForTitleOf`) decides.
- **Subtitles.** `useSubtitles` takes a track provider instead of `putio`.
  - put.io's provider is today's code.
  - Jellyfin: the item's subtitle streams. The text comes from `Stream.vtt` with the header.
  - Plex: SRT and WebVTT streams with a `key`, as native. The text comes from the key with the header.
  - WebDAV and folders: the sidecar files.
  - The menu's origin line is "In the File" for embedded tracks, else the source's name ("Living Room", "My NAS").
    Part 3's put.io rows still say "put.io".
  - OpenSubtitles works for every source, as today.
- **Chapters.** `rangeRead(entry)` gives part 3's `fileChapters(file, originalURL, fetchImpl)` the address and a
  `fetch` that can read it:
  - Jellyfin's `Videos/<id>/stream?static=true` and Plex's `Part.key`, read with the header;
  - WebDAV's file URL, with Basic;
  - folders through `File.slice`.
  - A refused read is "no chapters", as part 3.
- **Markers.**
  - The player starts `IntroTracker` and `CreditsTracker` with the entry's `MediaSource` as `source` and its server
    item id as `itemID`. Part 3 left both empty.
  - Jellyfin: the earliest `Intro` segment with an end after its start, and the latest `Outro` start.
  - Plex: the first `intro` marker with an end after its start, and the `credits` marker flagged `final`, else the
    latest credits marker.
- **Next Episode** picks, among the next episode's copies, the best one from the same source first, then the best
  copy of all (2.8; decision 13, a deliberate departure from native).

### 2.7 The credits tracker (part 3's leftovers)

`src/lib/player/creditsTracker.ts`:

1. **A generation counter.**
   - Every `start` and `cancel` bumps `generation`. An ask's answer is applied only if its generation is still
     current.
   - Today `start()` resets `cancelled`, so the old ask's answer could land on the new play.
2. **The server's answer is kept for the same item.**
   - The tracker remembers `{ source, itemID, pending, answered, serverStart }`.
   - A `start` for the same source and item id reuses the answer, or the ask still under way: no second request, and
     no hold when the answer is already known.
   - Another item asks afresh.
3. **A hold that React can follow.**
   - `subscribe(listener)` and `holding()` let `useSyncExternalStore` follow the hold.
   - The tracker schedules one timer for `askedUntil`, through an injected scheduler, and emits when it fires and
     when the marker answers.
   - `isHolding` stays as a getter for the existing callers.
   - The Player subscribes, so the Next Episode card shows the moment the hold ends, not on the next time update.

`IntroTracker` already has a generation counter. It gains nothing but its first real `MarkerSource`.

### 2.8 The library with several sources

`src/lib/library.ts`:

- **One list.** `snapshot.entries` holds every entry.
  - The put.io walk replaces only put.io's (`source` absent). Today it replaces all of them.
- **The writes are lazy.** `applySource`, `removeSource` and `noteSourceProgress` live in
  `src/lib/mediaServers/librarySources.ts`, a lazy chunk (with `sourceKeys.ts`). Callers get them with
  `const s = await library.sources()`. The first load keeps only what screens read: `isPutioEntry`, `sourceKeyOf`,
  `bestCopy`, `bestCopyOf`, `playedOnlyOnServer`, `sourceStatus` and `clear({ keepSources })`.
- **`applySource(key, read, deps)`** puts one source's read in place.
  - A complete read replaces that source's entries. An incomplete one merges, keeping entries it didn't see.
  - Matching:
    - Fix Match overrides (by file id) win.
    - A `known` match takes title, year and artwork from `tmdb.item(kind, id)` (part 4). Answers are cached in
      `pc.matches.v1` under `id|movie|<id>` / `id|tv|<id>`. When that lookup fails, the item has no match until the
      next read: it is never matched by name instead, as native's `knownOutcome`.
    - Anything else is matched by name, as put.io's files (`describeVideo` with the folder and grandparent).
  - It remembers every entry's `fileKey` in `sourceKeys`, then merges the read's progress (`noteSourceProgress`).
    Every item of the read is merged: one without progress counts as `{ seconds: startFrom, played: false }`, as
    native.
  - Then `recordTitleMarks` runs, as after native's refresh.
  - `snapshot.sources[key] = { readAt, count, complete }`.
  - A read that ends after a sign-out, or after its source was removed, writes nothing.
- **`removeSource(key)`** is native's `removeSource` (`dropState` and `dropStored`).
  - It drops that source's entries and its `sources` status.
  - For the source's file ids it also drops positions, watched marks, lengths, removed cards, `sourcePlayed`, Fix
    Match file choices and subtitle choices.
  - Title marks and the watch log stay. Other sources and put.io are untouched.
  - Because watch state goes with it, it runs only when a server is really removed or hidden. It never runs because
    the store hasn't loaded or a sign-in is missing.
- **`noteSourceProgress(values, readAt, firstRead)`** is a port of native's:
  - the three branches (a position, played at 0, reset);
  - `source: "putio"` for the shared watch state;
  - main profile only.
  - The "played only on the server" set is native's `sourcePlayed`. It is kept in the library snapshot
    (`snapshot.sourcePlayed`), as native's cached library keeps it, and read back for the entries the library still
    has.
  - Such a file is watched (`isFileWatched`, through `playedOnlyOnServer`) but never brings an Up Next card. When its
    title has no mark yet, `recordTitleMarks` marks it seen as of its last play here, else 0, as native.
- **put.io-only.** These take only ids ≥ 0:
  - `positionCandidates`, `pendingPositions`, `confirmGone`, `noteMissing`, `heldIDs`;
  - the `pending` flag of an own save;
  - Keep one version's `entries` (`replaceVersions` in `src/state/hooks.tsx`);
  - Make Room, which already reads put.io itself.
- **`isPutioEntry(e)`** is `!e.source && e.id >= 0`.
- **`bestCopy(copies)`** is the copy watched last (`lastWatchedCopy`). Failing that, put.io's first, then the order
  the libraries are listed in. Title pages and Hero cards play it, through `bestCopyOf(entry)` (the best copy of that
  entry's movie or episode).
- **`clear({ keepSources })`** runs at put.io sign-out with `keepSources: true`.
  - It always keeps media-server entries, their `sources` status and `sourcePlayed`.
  - Their watch state (the positions, watched marks, removed cards, log entries and Fix Match file choices of ids < 0)
    depends on who was in use, as native's `resetToMainOrDefaults(withoutPutio:)`:
    - the main profile: its current state stays;
    - another profile: main's copy is taken, never the leaving profile's;
    - a stale profile left from another account (main's copy isn't at hand): none is kept.
  - Titles are then marked again from the kept watched files. Everything else is dropped.
- **"Recently Added to put.io"** (Home, Movies and TV) becomes "New in Your Library", as part 4 deferred it to here.

**The refresh** (`src/lib/mediaServers/refresh.ts`, a lazy chunk with every client) runs when `refreshLibrary` runs:

- the first time, when due, and on Update Now;
- after a server is added (only that one);
- with or without put.io.

It builds the sources from the store (`registry.ts`) and reads each one in parallel, each with its own reach
timeout. A source that fails keeps its last entries. Its status goes to `sourceReadStatus`, kept in memory, for
Settings. Hidden Plex servers aren't sources. A source whose sign-in is missing isn't built, and Settings offers
"Sign in again".

### 2.9 put.io optional

- **`App.tsx`.**
  - The `if (!putio) return <SignIn />` wall goes.
  - Without put.io, the app shows its pages for one person in this browser:
    - profiles live in put.io, so there is no Who's watching? and no Kids profile;
    - `waitingView` already answers "ready, no picker" without put.io.
  - Routes that need put.io (`/files`, `/files/:id`, `/trash`) go to `/settings?page=media-servers` without it.
  - Library's Files link and Downloads section show only with put.io.
- **Sign-in.** `SignIn.tsx` is split.
  - `PutioCodeSignIn` is the code panel (unchanged behaviour). The welcome flow and Settings → Media Servers open it
    in a dialog.
  - The full-page `SignIn` stays only as the fallback for a revoked token: the page says "put.io signed you out" and
    offers the code, or "Continue without put.io".
- **Settings' account card.**
  - Without put.io it reads "Not signed in to put.io" with "Sign In".
  - With put.io, Sign Out's confirmation becomes "Sign out of put.io? This browser forgets your put.io library and
    profiles. Your media servers stay."
- **Signing out** works as today: `leaveAccount`, then `forgetAccount`. The library's clear keeps sources (2.8; their
  watch state follows who was in use), and media servers and their secrets aren't touched.
- **The search-sources loader** already runs only with a token.

### 2.10 The Get gate

`src/lib/getGate.ts`:

```ts
export const getGateOpen = (g: { putio: boolean; kids: boolean; providers: number }) => g.putio && !g.kids && g.providers > 0;
```

- **What `providers` is.** `enabledProviders(settings, status, fetcher).length` counts the sources in a loaded
  `search-sources.json` that are on. That is exactly native's "file read and a source on".
- **`useGetAndWatch().canGet`** becomes this.
- **Every Get entry point is hidden, not disabled, while the gate is closed:**
  - Hero: Get & Watch;
  - Title: Get & Watch, Versions, Get season;
  - episode rows: Get, and the menu's "Choose a Version…";
  - Search: the result buttons;
  - Settings: the Smart Get row.
  - Search's disabled button and its `cantGet` tooltip go.
- **Settings → Search Sources and put.io Folders** show whenever put.io is connected.
- **A title page with no copy and a closed gate** shows neither Play nor Get, as native.

### 2.11 Settings → Media Servers

A new page in the lazy Settings chunk, `?page=media-servers`, titled "Media Servers". Its hub row sits first in the
Library group and reads "1 library" / "N libraries".

1. **put.io and Jellyfin.**
   - The put.io row: "Signed in as {name}" with Sign Out, or "Not signed in" with "Sign In".
   - One row per Jellyfin server: its name, "{user} · {n} videos", "Can't reach this server" when the last read
     failed, and Remove. A missing token shows "Not signed in. Sign in again.", which opens Add Jellyfin with the
     address.
   - Footer: "Titles in more than one library play from the one you watched last."
2. **Plex**, once an account is added.
   - "Signed in as {username}".
   - One row per server: its name, "Local" / "Remote" / "Relay" / "Not connected yet", and "Show in Library" as a
     toggle.
   - "Remove Account".
   - Footer: "Hidden servers leave your library; their watch progress comes back from Plex when you show them
     again."
3. **WebDAV.** One row per server: name, host, "{n} videos", Edit and Remove. "Not signed in. Tap to sign in."
   opens Edit.
4. **Folders.** One row per folder: name, "{n} videos", "Allow access" while permission is `prompt`, and Remove.
5. **Adding.**
   - "Add Jellyfin Server" and "Add WebDAV Server".
   - "Add Plex Account" while there is none.
   - "Add Folder", or the footer saying folders need Chrome or Edge.
6. **Footer:** "Putio & Chill talks to your servers from this browser; nothing goes through our servers. Addresses
   need https://, except home-network addresses in Chrome and Edge, which ask first. WebDAV servers must allow this
   site (see Help)."

**The dialogs** (`src/components/mediaServers/`) follow native's forms:

- **Add Jellyfin Server.**
  - "Server address" with Continue, which checks.
  - The server's name, then "Use Quick Connect" ("In Jellyfin, open your profile → Quick Connect and enter this
    code.", "Waiting for approval") or "Sign in with password" (Username, Password, Sign In).
  - The reach note when `localNetwork`.
- **Add Plex Account.** "Asking Plex for a code", the 4 letters, "Go to plex.tv/link and enter this code.", "Open
  plex.tv/link" (a new tab), "Waiting for you to enter it".
- **Add / Edit WebDAV Server.**
  - Server address, Name (optional), Username (optional), Password.
  - The footer is native's: "On your home network http:// works; your password is sent unencrypted there. Use
    https:// when you can."
  - When editing, it adds " Leave the password empty to keep the saved one."
  - Save lists `/` first.
- **Add Folder** is the system picker. There is no dialog.

Removals ask first, with native's texts:

- "Remove {name}?" — "Its videos leave your library. You can add it again later." For a folder, "Its videos leave
  your library. Files stay where they are."
- "Remove your Plex account?" — "Its servers' videos leave your library. You can add it again later."

### 2.12 The welcome flow

`src/pages/Welcome.tsx` (lazy) and `src/components/PosterWall.tsx`, with `src/styles/welcome.css`.

- **Who sees it.** It shows instead of the app while `pc.onboarded.v1` isn't `"1"`.
  - At start-up, a browser that already has a put.io token, any media server or a library sets the flag. Existing
    users never see the flow, as native.
  - In fake mode, `?welcome` in the address shows it anyway (native's `-demoOnboarding`).
- **Page 1.**
  - The poster wall: TMDB trending posters (`tmdb.trending("all")`) in 5 columns on wide screens and 3 on phones,
    drifting by CSS animation. A `prefers-reduced-motion` user sees them still. Without posters, the app's
    gradient.
  - The wordmark "Putio & Chill", "Your movies and shows, from everywhere." and "Get started".
  - Without a TMDB token, the sign-in page's message shows, and Get started still works.
- **Page 2.**
  - The title "Where are your movies?" and the subtitle from section 1.
  - A grid of cards from `libraryChoices(...)` (port of `LibraryChoices.make`). Generic inline icons, never
    company logos.
  - Tapping a card:
    - put.io opens `PutioCodeSignIn` in a dialog;
    - Plex opens Add Plex;
    - Jellyfin and WebDAV open their dialogs;
    - Folder opens the picker.
  - An added put.io or Plex card shows its name, and tapping it does nothing more (sign-out is in Settings).
  - Bottom: "Start watching" with one library or more, else "Just browse for now". Either sets the flag and goes to
    Home. Back returns to page 1.
  - Layout: 2 columns under 600 px, 3 above, at most 900 px wide, centered.
- **What isn't there.** Nothing about Get or `search-sources.json`, no MDBList key, no notification prompt.

### 2.13 Fake mode

`VITE_FAKE_PUTIO=1 npm run dev` (port 5174) gains `src/dev/fakeMediaServers.ts`. It answers from memory through
the same `fetch` hook as the fake put.io, so nothing reaches a network.

- **Jellyfin at `https://jellyfin.fake.invalid`.**
  - Its server is named "Fake Jellyfin".
  - Quick Connect is on and approves after 6 s. The password sign-in takes `alex` / `fake`.
  - A Movies library with "Arrival" (TMDB 329865), and a Shows library with Bluey (82728) S01E02 and S01E03.
  - S01E02 has an Intro segment 0:15–0:45 and an Outro from 6:10.
  - Reports and played marks are recorded and change the items' user data.
- **Plex.**
  - plex.tv's `pins` gives "FAKE", claimed after 6 s. The user is `alex-fake`.
  - `resources` lists "Living Room" with a local `https://192-168-1-20.fake-plex.invalid:32400`, a remote and a relay
    address.
  - That server has `identity`, sections (Movies: "Inside Out" 150540; TV Shows: Bluey S01E04 with intro and credits
    markers), `metadata?includeMarkers=1`, `timeline`, `scrobble` and `transcode/universal/stop`.
- **WebDAV at `https://dav.fake.invalid`.**
  - It answers `PROPFIND` (Basic `alex:fake`) for `/Movies/Sintel (2010)/Sintel (2010).mp4` with `Sintel
    (2010).en.srt`, and `/Shows/Flash Gordon/Season 01/Flash Gordon S01E01.mp4`.
  - Preflights are answered as a CORS-enabled server would.
- **Folders.** `window.showDirectoryPicker` is replaced by an in-memory directory: "Home Videos" holding
  `Big Buck Bunny (2008).mp4` and `Big Buck Bunny (2008).en.vtt`. Its permission is `prompt` after a reload, until
  "Allow access" is pressed.
- **Video.**
  - `npm run fake:media` also writes `.fake-media/sample.mp4`, a 7-minute 360p test pattern.
  - Jellyfin's and Plex's HLS URLs point to `/fake-media/bluey/index.m3u8`, through a prototype override as for
    put.io, so hls.js still sends the headers to the dev server.
  - WebDAV's file URL and the fake folder's files are `/fake-media/sample.mp4`, as a URL or a fetched `File`.
  - Without the media, the player fails, which is a check for the error text.
- **The service worker** isn't exercised in fake mode: the fake's WebDAV URLs are same-origin. Its unit tests cover
  it.
- **Checking without put.io.** Sign out in Settings, then sign in again through the fake code (approved after 6 s,
  as today).

### 2.14 Screens and copy (verbatim)

- **Welcome:**
  - "Putio & Chill" · "Your movies and shows, from everywhere." · "Get started"
  - "Where are your movies?" · "Add as many as you like. You can change them later in Settings → Media Servers."
  - Cards: "put.io" "Cloud downloads" · "Plex" "Your Plex servers" · "Jellyfin" "Your Jellyfin server" · "WebDAV"
    "A NAS or computer" · "Folder" "On this computer"
  - Card details: "Connected" · "{n} servers" · "{n} folders"
  - "Start watching" · "Just browse for now" · "Back"
- **Media Servers:**
  - "Media Servers" · "{n} library" / "{n} libraries"
  - "Signed in as {name}" (native's "Signed in" while the put.io account loads) · "Not signed in" · "Sign In" · "Sign Out"
  - "{n} video" / "{n} videos" · "Can't reach this server" · "Not signed in. Sign in again." · "Not signed in. Tap to
    sign in."
  - "Local" · "Remote" · "Relay" · "Not connected yet" · "Show in Library" · "Remove Account" · "Allow access" ·
    "Remove" · "Edit"
  - "Add Jellyfin Server" · "Add Plex Account" · "Add WebDAV Server" · "Add Folder"
  - The footers in 2.11, and "Folders need Chrome or Edge on a computer. Other browsers can't keep access to a
    folder."
  - A WebDAV row whose last read was refused (native): "Wrong username or password. Tap to change it."
  - A removal, or a Plex server hidden, that couldn't be made (nothing changed; no native equivalent, as native's
    removal can't fail this way): "Couldn't change your media servers. Try again."
- **Jellyfin:**
  - "Server address" · "Continue" · "Use Quick Connect" · "Sign in with password" · "Username" · "Password" ·
    "Sign In" · "Waiting for approval"
  - "In Jellyfin, open your profile → Quick Connect and enter this code."
  - "Use the address you open Jellyfin with. http:// works on your home network; anywhere else needs https://."
  - "Enter the server's address, like 192.168.1.20:8096 or https://jellyfin.example.com."
  - "Use https:// for servers outside your home network."
  - "Couldn't reach a Jellyfin server at that address." · "Wrong username or password." · "Couldn't sign in. Check the
    address and try again."
  - "The code wasn't approved in time. Try again." · "Quick Connect didn't work. Try again or sign in with your
    password." · "That server didn't identify itself."
- **Plex:**
  - "Asking Plex for a code" · "Go to plex.tv/link and enter this code." · "Open plex.tv/link" · "Waiting for you to
    enter it"
  - "The code expired. Try again." · "Couldn't sign in to Plex. Try again." · "Try Again" (native's button after a
    failure)
- **WebDAV:**
  - "Server address" · "Name (optional)" · "Username (optional)" · "Password" · "Save" · "Cancel"
  - The title "Add WebDAV Server", or "Edit WebDAV Server" for a listed server (native)
  - "The address of the WebDAV share. Outside your home network it needs https://."
  - "Enter the server's address, like 192.168.1.20:5005 or https://dav.example.com."
  - "Wrong username or password."
  - "Couldn't read this server from the browser. It may be off, on another network, or not allow this site (CORS)."
  - Native's WebDAVSetup messages: "Use https:// for servers outside your home network." · "This server needs a
    username and password." (401/403 without a username) · "Nothing is at that address. Check the path." (404) ·
    "That address answered, but it isn't a WebDAV server." (an unreadable answer) · "Couldn't reach a WebDAV server at
    that address." (any other failure, and when the form's code can't load) · "Enter the password to sign in again."
    (editing a server whose password is gone, with the field empty)
- **Folders:** "This folder is already in your library." · "A folder inside this one is already in your library.
  Remove it first, then add this one."
- **Reach:**
  - "This browser can't reach http:// addresses from a secure page. Use the server's https:// address."
  - "This browser will ask to let Putio & Chill reach devices on your network. Allow it."
- **Player:**
  - "This browser can't play from {Jellyfin|Plex}."
  - "This file's format doesn't play in a browser. Plex and Jellyfin convert videos; plain files play only in formats
    the browser knows, like MP4."
  - "This browser can't sign in to this WebDAV server for video. Try Chrome, Edge or Safari, or allow reading without
    a password on your home network."
  - "{server} couldn't stream this video right now."
  - "This video isn't in your library any more."
  - "This library isn't signed in. Sign in again in Settings → Media Servers."
  - "This video can't play right now. Try again." (the player's code didn't load)
  - A folder the browser must be asked about again: "Can't reach this folder. Allow access in Settings → Media
    Servers."
- **Settings account card:** "Not signed in to put.io" · "Sign out of put.io? This browser forgets your put.io library
  and profiles. Your media servers stay."
- **Home, Movies, TV:** "New in Your Library".
- **Revoked put.io:** "put.io signed you out." · "Continue without put.io".

## 3. Data formats

| Key | Shape | Notes |
|---|---|---|
| `pc.mediaServers.v1` | `{ version: 1, jellyfin: JellyfinServer[], plexAccount?: {username, uuid}, plexServers: PlexServerRecord[], plexCheckedAt?: number, webdav: WebDAVServer[], folders: FolderRecord[] }` | Native's records, as JSON |
| `pc.mediaServerSecrets.v1` | `Record<string, string>` | Native's keychain account names |
| `pc.deviceID.v1` | UUID string | Made once |
| `pc.sourceKeys.v1` | `Record<webID, nativeDigits>` | Never cleared |
| `pc.onboarded.v1` | `"1"` | The welcome flow is done |
| `pc.library.v1` | gains `sources: Record<SourceKey, {readAt, count, complete}>` and entries' `source` | Older snapshots read as before |
| IndexedDB `pc-folders` (v1), store `handles` | `FileSystemDirectoryHandle` by folder id | Removed with the folder |

The records:

- `JellyfinServer`: `{serverID, name, address, userID, userName}`.
- `PlexServerRecord`: `{serverID, name, connections: {uri, isLocal, isRelay}[], connection?, isHidden}`.
- `WebDAVServer`: `{id, name, address, username?, hasPassword}`.
- `FolderRecord`: `{id, name}`.

Addresses are strings, normalized.

The profile file doesn't change shape. Big ids are read and written with their exact digits.

## 4. What a browser can't do (and what the web does instead)

| Native | The web | Why |
|---|---|---|
| Any http server on the home network | https addresses everywhere; http private-IP and `.local` addresses in Chromium after its local-network prompt | Mixed content and Local Network Access rules |
| WebDAV from any server | Only servers that allow this site (CORS) | Browsers enforce CORS; a proxy would be open or blind to the home network |
| Original-file playback from Jellyfin and Plex | Their HLS, copying H.264 | A `<video src>` can't send a token header, and tokens never go in URLs |
| The built-in player for MKV, AVI and the rest | Formats the browser can play; a clear message otherwise | No decoder of our own in a web page |
| Files-app folders, SMB, USB, iCloud | Folders on this computer in Chromium (File System Access) | Safari and Firefox can't keep folder access |
| Folder access kept for good | Chrome may ask again after a reload ("Allow access") | The browser's permission model |
| Credentials in the keychain, device only | localStorage in this browser, never in the profile or a URL | No keychain on the web |
| `-demoOnboarding` | `?welcome` in fake mode | Dev-only switch |
| Plex tested on a live server | Not tested live either; fakes only | No live server in checks (rule: never call real servers) |

## 5. Error handling

- **Reach.**
  - A `ReachError` while adding says what the server type's dialog says.
  - On a library read, it marks the source "Can't reach this server" and keeps its last entries.
  - A Plex `ReachError` tries the next address, as native.
- **Sign-in.**
  - Jellyfin 401 → "Wrong username or password."
  - A Plex PIN 404 → "The code expired. Try again."
  - A WebDAV 401/403 → "Wrong username or password."
  - A missing token or password on read → the source isn't built, and Settings shows "Sign in again".
- **Timeouts.** Jellyfin and Plex reads get 8 s to first answer. WebDAV's top folder gets 15 s, then its walk
  budget. Folder walks have no network timeout, but a 60 s budget from their start; past it, what was found is kept.
- **Partial reads.** An incomplete WebDAV or folder walk merges instead of replacing.
- **Playback.**
  - hls.js fatal network error → "{server} couldn't stream this video right now."
  - Media error on a plain file → the format message.
  - A WebDAV video without the worker → its message.
- **Reports** never throw and never stop playback, as native.
- **Folder permission.** `"prompt"` or `"denied"` → not read, last entries kept, "Allow access" shown. A handle
  that no longer resolves (the folder was moved) is "Can't reach this folder".
- **Storage full.** Every new store uses `writeJSON`, which swallows quota errors. A failed IndexedDB write while
  adding a folder → "Can't add this folder".
- **Profile file.** A big id that isn't a valid integer string is kept untouched in the map, as now for unreadable
  entries.

## 6. Testing

Every client and rule is a pure module with an injected `fetch` or fake handles, tested in Vitest's node
environment:

- `sourceID.test.ts`: the native vectors below; `webIDOf` is negative, safe and keeps order.
- `profileJSON.test.ts` and `profileFile.test.ts`:
  - big integers survive parse and write;
  - a fixture with a native media-server position, hidden card, subtitle pick and log entry reads and writes back
    byte-identical;
  - safe ids are unchanged.
- `creditsTracker.test.ts`:
  - a stale ask after a restart writes nothing;
  - the same item reuses its answer (one request) with no hold;
  - another item asks again;
  - subscribers are told when the hold ends (fake scheduler) and when the marker answers.
- `markers.test.ts`: `sharedMarkers` makes one request per item and keeps 20.
- `serverAddress.test.ts`: native's `ServerAddress` cases, plus the `reachOf` table.
- `folderRules.test.ts` and `sidecarSubtitles.test.ts`: native's cases.
- `store.test.ts`: add and remove for each kind; secrets kept apart; device id once; Plex servers replaced keeping
  hidden flags and addresses; WebDAV edits (same user keeps the password, another user needs one); `hasAny`.
- `jellyfin/*.test.ts`: ports of `JellyfinClientTests` and `JellyfinSourceTests`, and the sign-in state machine
  (password, Quick Connect approve, timeout, 3 failed polls, cancel by a new address).
- `plex/*.test.ts`: ports of `PlexClientTests`, `PlexSourceTests` and `PlexPlaybackTests`, the connector (order,
  identity before token, re-verify, repick), the PIN flow (expiry 404, tolerated failures), and the scrobble
  rule (90%).
- `webdav/*.test.ts`: `parseMultistatus` (prefixes, absolute and relative hrefs, encoded names, the folder itself,
  404 propstat), and the walk (limits, failed subfolder → incomplete, sidecars, skipped folders).
- `folders/source.test.ts`: the walk over fake handles, ids, sidecars, the `prompt` state, already-added and
  holds-added.
- `library.sources.test.ts`:
  - `applySource` (replace vs merge, known matches through a fake `details`, overrides, `sourceKeys`);
  - `noteSourceProgress` (native's cases);
  - put.io-only filters;
  - `bestCopy`;
  - `clear({ keepSources })`.
- `getGate.test.ts`: native's four gate cases, and Kids.
- `libraryChoices.test.ts`: native's `LibraryChoicesTests`.
- `mediaAuthSW.test.ts`: evaluates `public/media-auth-sw.js` with a fake `self`:
  - a rule adds the header;
  - other URLs pass;
  - an expired rule doesn't apply;
  - clear empties the rules;
  - `Range` survives.
- `playSource.test.ts`:
  - each kind's stream shape, with no secret in any URL (asserted with a scan);
  - the reports' order and the once-only `played`;
  - another profile reports nothing.
- `fakeMediaServers.test.ts`: the fake answers each endpoint the clients use, and owns only `.invalid` hosts and
  plex.tv.
- A guard test, `noSecretsInURLs.test.ts`, builds every client with a token `SECRET-123` and records every URL each
  one makes through a fake `fetch`. None may contain it.

Browser checks happen in fake mode only, against the checklist in the plan's last task. No real server, put.io
account or plex.tv is used.

Native's test vectors for `SourceID.stable`, computed with native's algorithm:

| Key | Native id | Web id |
|---|---|---|
| `jf:server-1:item-1` | −3752880144382101901 | −1832461007999074 |
| `px:machine-1:501` | −5227074416886181674 | −2552282430120206 |
| `dav:dav-1:/Movies/Sintel (2010)/Sintel (2010).mp4` | −4068614987255442703 | −1986628411745822 |
| `dir:folder-1:Shows/Flash Gordon/Season 01/E01.mkv` | −6531913534254766772 | −3189410905397836 |

## 7. Docs

- **FEATURES.md.**
  - A "Libraries" section: put.io, Jellyfin, Plex, WebDAV, folders; what each needs from the server and the
    browser; the reach table; "WebDAV and CORS" with examples.
  - The welcome flow, and the Get gate.
  - "Not in the web version" adds original-file playback from servers, formats a browser can't play, and folders
    outside Chromium.
- **DEVELOPMENT.md.** Fake media servers, the `?welcome` switch, `sample.mp4`, and the checklist.
- **ARCHITECTURE.md.**
  - The `src/lib/mediaServers/` table and the storage keys.
  - The id scheme, and the service worker.
  - Two data-flow examples: "A Plex episode plays" and "Signing out of put.io with a Jellyfin server".
- **README.md.** One sentence: play from put.io, Plex, Jellyfin, WebDAV or a folder.

## 8. Not in this part

- **Original-file playback from Jellyfin and Plex** (a token would have to go in a URL).
- **A decoder for formats browsers can't play**, such as MKV outside Chromium, AVI, or DTS audio.
- **Folders in Safari and Firefox.** A per-visit `webkitdirectory` pick was considered and left out (decision 14).
- **A proxy for media servers of any kind.**
- **Server artwork.** Posters stay TMDB's.
- **SMB and NFS shares**, except through a folder the operating system mounted and Chromium can pick.
- **Apple-only:** AirPlay, tvOS screens, Duo, widgets, Ask Chill, Siri intents.
- **Where to Watch**, never.

## 9. Decisions made without the user

1. **No proxy for media servers.** The browser calls Jellyfin, Plex, plex.tv and WebDAV directly. A function can't
   reach a home network, a proxy to typed hosts would be open, and video through a Worker is out. Part 1's proxy
   rule is untouched.
2. **Reach rules.**
   - https always.
   - Plain http only from an http page, or as Chromium's Local Network Access for private-IP literals and `.local`.
   - Everything else is refused at add time with an explanation.
3. **Plex prefers `plex.direct` https addresses.** Plain-http Plex addresses are tried only where reach allows.
4. **Credentials per browser** in `pc.mediaServerSecrets.v1`, apart from the lists. Never in the profile file, URLs,
   logs, errors or query keys. Kept across a put.io sign-out.
5. **Header auth everywhere, and HLS for Jellyfin and Plex**, so no token is ever in a URL. Original-file playback
   from them isn't offered.
6. **A media-auth service worker for WebDAV with a password.** Plain JS in `public/`, rules in memory, no cache, no
   logs, registered only when needed. Unit-tested by evaluating the real file.
7. **Plain files play only in formats the browser knows**, with a clear message. No guessing before trying.
8. **Native-compatible ids**, with a web id of `native >> 11` and the native digits kept in `pc.sourceKeys.v1`.
9. **Big ids in profile files are read and written exactly.** Part 2 dropped them; this part fixes that first.
10. **No profiles without put.io.** The app is one person in this browser, as native.
11. **put.io sign-out keeps media servers and their entries.** Their watch state stays when the main profile was in use,
    becomes main's copy when another profile was, and is dropped for a stale profile from another account, as native's
    `resetToMainOrDefaults(withoutPutio:)`.
12. **The Get gate hides entry points** instead of disabling them, as native. Search's disabled button goes.
13. **Play uses the copy watched last** across libraries, then put.io, then the order the libraries are listed in.
    Next Episode prefers the same source: among the next episode's copies from the library playing now, the best one
    (the copy watched last, as `bestCopy`); only when that library has none, the best of all copies.
    - **A deliberate departure from native.** Native's `NextUpFinder.best` picks across every library the copy with
      the largest `resumeSeconds`, with no source preference.
    - **Why.** The web's copy rule (`resumeForTitleOf`) already carries the position of the copy watched last into
      whichever copy plays ("Resumed at … from another version"). So native's largest-resume pick keeps no progress
      that this doesn't. Staying on one library also avoids switching servers, reach or sign-in mid-binge.
14. **Folders only with File System Access** (Chromium on a computer). A per-visit `webkitdirectory` fallback for
    Safari and Firefox was left out: a library that empties on every reload, with watch state pointing at nothing, is
    worse than an honest "needs Chrome or Edge".
15. **Folder permission after a reload** is asked with an "Allow access" button. The last entries stay meanwhile.
16. **WebDAV requires CORS on the server.** The add dialog tests it and explains a failure. FEATURES.md gives server
    examples.
17. **Web headers for Plex** (`X-Plex-Platform: Web`). The transcode request keeps native's iOS profile query for
    H.264/AAC.
18. **No server artwork.** TMDB's posters, as everywhere else.
19. **The welcome flow shows only to new browsers.** A put.io token, a media server or a library at start-up sets
    `pc.onboarded.v1`. `?welcome` shows it in fake mode.
    - **Added at the Task 17 review (the coordinator's decision: "existing users never see it" governs).** Saved
      settings (`pc.settings.v1` exists; checked, not parsed) and a revoked put.io sign-in (`pc.putio.revoked`) count
      too, in the start-up mark and in the check that shows the flow. So someone who signed out of put.io on purpose
      (their settings stay) never sees the flow either.
    - The flow ends on the page the browser opened on (a shared link), with its query but without `welcome`; Home when
      it opened on `/`.
20. **No TMDB token field** in the welcome flow. The web's token is build-time (`VITE_TMDB_TOKEN`), so it shows the
    sign-in page's message instead.
21. **The welcome flow's Folder card is left out** where folders aren't supported, as native leaves it out on Apple
    TV. Settings explains why.
22. **The full-page put.io sign-in stays only for a revoked token**, with "Continue without put.io".
23. **"Recently Added to put.io" becomes "New in Your Library"** (deferred here by part 4).
24. **`sharedMarkers`** makes one request per item for intro and credits (Plex metadata, Jellyfin segments).
25. **The credits tracker keeps a server answer per item** and exposes `subscribe` / `holding` for React.
26. **Reports to servers come from the main profile only**, as native's shared watch state.
27. **Fake mode fakes every server in memory**, including plex.tv. Videos come from `.fake-media/`. The service worker
    is covered by unit tests only.
28. **No live server is used in any check**, so Plex and WebDAV-with-CORS stay unverified live, as Plex is on native.
29. **The welcome flow's Folder card reads "On this computer"**, not native's "Files, SMB, USB, iCloud": the web's
    folders are the computer's own (a mounted share counts, if Chromium can pick it).
30. **Jellyfin's Quick Connect secret goes in a query**, because Jellyfin's API only takes it there
    (`QuickConnect/Connect?secret=`). It is one-time, expires with the code within 5 minutes, is never stored and
    never logged. Tokens and passwords never go in a URL.
