# Features

Everything the web version of Arcana does, by area. It is a port of the
[native app](https://github.com/Ethos-lab/putio-and-chill) for iPhone, iPad and Apple TV; the last section
lists what the web version leaves out.

- [Getting started](#getting-started)
- [Profiles](#profiles)
- [Kids profiles](#kids-profiles)
- [Home and browsing](#home-and-browsing)
- [Titles and people](#titles-and-people)
- [Coming Up](#coming-up)
- [Search](#search)
- [Surprise Me](#surprise-me)
- [Getting releases](#getting-releases)
- [IMDb](#imdb)
- [Blast from the Past](#blast-from-the-past)
- [Library, Files and Trash](#library-files-and-trash)
- [Libraries](#libraries)
  - [WebDAV and CORS](#webdav-and-cors)
  - [The welcome flow](#the-welcome-flow)
  - [The Get gate](#the-get-gate)
  - [Known limits](#known-limits)
- [Playback](#playback)
- [Subtitles](#subtitles)
- [Ratings](#ratings)
- [Settings](#settings)
- [Not in the web version](#not-in-the-web-version)

## Getting started

- **put.io sign-in**: a short code to enter at put.io/link, the same as on Apple TV, so the app never sees a password.
  The app polls put.io until the code is used; an expired code can be replaced with one click.
- **No chill account**: nothing needs one. Search sources come from a file in your put.io (see Getting releases).
- **Optional key**: an OpenSubtitles API key (subtitle search in the player). It lives in Settings and stays in this
  browser.
- **Nothing to install**: a static site, served from Cloudflare Pages or any host, that works on a phone-sized window
  as well as a desktop one.

## Profiles

- **Who's watching?**: after sign-in, the app asks who is watching before it shows anything else, until a profile is
  picked in this browser (also when there is only one). The pick is remembered per put.io account. The avatar in the
  top bar opens Who's watching? again to switch, and so does Settings → Profiles.
- **Shared with the native apps**: profiles live in put.io, in a folder named `Putio & Chill Profiles` at the top of
  your put.io, one file per profile and one per photo. The native apps read and write the same files, so a profile
  made on one device shows up on every other one.
- **Per profile**: Continue Watching and watch positions, watched marks, the watch history, My List, recent searches,
  the subtitle picked for each file, the IMDb link, and the personal settings: Playback (auto-play when ready,
  auto-play next episode, audio language), subtitle language and style, and Smart Get's one-tap Get, quality, max
  size and the lowest resolution Versions lists.
- **Shared by every profile in this browser**: the OpenSubtitles key, Library and put.io Folders settings, Make Room,
  Keep one version and the search source switches.
- **The main profile** is the account's first one. When the web makes it, it starts from this browser's history and
  takes your put.io user name. It can't be deleted. Only the main profile uses put.io's own watch positions (the ones put.io's other apps see too). Every
  other profile keeps its positions in its own file and never reads or changes put.io's. Switching away from the main
  profile first sends any position put.io doesn't have yet (for up to 5 seconds).
- **Seen per title**: a watched mark belongs to the movie or the episode, not to one file. Another copy or a new
  version of something you watched counts as watched too. Plays here go into the profile's watch history marked
  "Web", so the native apps' Continue Watching sees them, and plays on other devices show here. Mark as Unwatched in a
  native app clears the title here too, on every copy.
- **Photos and icons**: Choose Photo crops a picture to a 512 × 512 square and saves it in put.io with the profile.
  Or pick one of 12 icons, each on its own colour.
- **Names**: 1 to 20 characters, and no two profiles with the same name (capitals don't count). "Guest" is refused:
  it's built into the native apps, which delete any other profile called that (the main one and Kids profiles aside).
- **No limit** on how many profiles there are.
- **Joining with your own history**: when this browser first signs in to an account that already has profiles, the
  history it has of its own (videos played here, watched marks, My List, recent searches) is held aside. Picking the
  main profile merges it into main. Adding a profile with **Start with this browser's watch history** on gives it all
  to the new profile. Picking any other profile gives it to main first.
- **Saving**: changes go to put.io every 30 seconds when something changed, right away when the tab is hidden or
  closed and when the player closes, and at most once a minute while a video plays. put.io is read again at start,
  when the tab comes back to the front (at most once a minute) and when Who's watching? opens. Something changed on
  another device replaces what is here, and positions and marks merge so the newest wins.
- **Deleting a profile** removes its history and lists from every device.
- **put.io out of reach**: the app keeps working on the copies in this browser and tries again later. The editor says
  "Couldn't reach put.io to save profiles." or "Couldn't read profiles from put.io."
- **Sign Out** saves the profile in use first (for up to 5 seconds), then this browser forgets the account's profiles
  and history. The profiles stay in put.io. Intro times, learned credits lengths and chapters read from files are
  forgotten too, since they list the episodes and shows played.

## Kids profiles

- **Making one**: in the profile editor, turn on **Kids profile** and choose the child's birth month and year (this
  year back to 17 years ago). The main profile can't be a Kids profile, and the Kids section isn't shown while a Kids
  profile is in use.
- **Age ratings**: each movie and show's age rating comes from TMDB for your browser's region (from its language,
  for example `en-GB` is the UK), else the US. A Kids profile shows a title only once its rating is known and fits the
  child's age. Titles without a rating, and titles whose rating can't be looked up, stay hidden. Ratings are kept in
  the browser for 30 days (7 days when a title has none); a failed lookup is tried again after a minute.
- **What it filters**: every row and list: Home, Movies, TV, See all pages, Coming Up, Search, people's credits,
  More Like This, Surprise Me, My List, Continue Watching, Up Next, Library and Recently Added.
- **What it hides**: Get & Watch, Versions, Get season, Choose a Version, the season offer, "Search releases for …",
  Files and Trash, Library's delete, transfers and Fix Match, the IMDb watchlist row and link, and the trailer. A link
  to a title the child may not see shows "Not available in this profile".
- **Longer lists**: in a Kids profile, Search reads up to 5 pages of results by itself and See all pages load 10
  pages by themselves; after that, **Show more** loads the next. (The native apps have no such limit.)
- **The PIN**: one 4-digit parent PIN per put.io account. It is made when the first Kids profile is saved (typed
  twice) and kept only as a salted hash in the main profile's file, so the same PIN works on every device. Five wrong
  tries in a row lock the pad for a minute.
- **Where it's asked**: inside a Kids profile, to open Settings or Who's watching? (the avatar in the top bar), to
  switch to another profile or manage profiles, and to sign out. Staying in the same Kids profile needs no PIN.
- **Forgot PIN?**: on the web it only explains: "To reset the PIN, open Arcana on an iPhone, iPad or Mac, go
  to Settings → Change PIN and choose Forgot PIN? there. The new PIN works here too once it syncs." The app's Forgot
  PIN? asks for the put.io password, so a child can't use it. While the pad is open after Forgot PIN?, the web reads
  put.io again each time the tab comes back, so the new PIN works at once. When a Kids profile exists but no PIN does
  (made on another device or by an older version), the pad says "No PIN is set yet. Make one in Arcana on an
  iPhone, iPad or Mac." and no digits get through. A parent can also make one on the web from an ordinary profile:
  changing a Kids profile's birth month or year, or making a profile a Kids profile, asks for one.
- **Why the web doesn't reset the PIN itself**: a web page can't make put.io ask for the password. The web's own
  sign-in uses put.io/link in a browser that is usually signed in to put.io already, so a child could approve such a
  code and set a new PIN. The web points to the apps instead.
- **A household with no iPhone, iPad or Mac**: clear this site's data in the browser (site settings → clear data),
  then sign in to put.io again. Who's watching? asks again, and an ordinary profile can be picked. That gets the
  browser out of the Kids profile; the PIN in put.io stays as it was. To make a new PIN without the apps, delete the
  Kids profiles from an ordinary profile (deleting the last one resets the PIN) and add them again. The web lock is
  weaker than the apps' for this reason: anyone who can clear the browser's data and sign in to put.io gets past it.
  It is a parental lock, not security against someone who knows the put.io password.
- **Change PIN**: Settings → Profiles, from an ordinary profile, when a PIN is set: the current PIN, then the new one
  twice.
- **Deleting**: deleting the last Kids profile resets the PIN, and the next Kids profile asks for a new one. Deleting a
  Kids profile while others are left asks for a new PIN first.

## Home and browsing

<img src="images/home.jpg" width="100%" alt="Home">

- **Featured slider**: trending titles with full-bleed art, year, rating and actions; advances every nine seconds.
- **Can't decide?**: two cards, **Surprise Me** (something new for a mood) and **Blast from the Past** (a favorite
  you've watched).
- **Continue Watching**: one card per movie or show, with the time left, from the profile's watch positions (put.io's
  own in the main profile). A video
  watched to its last 10% (at most its last 10 minutes; a found credits start at 80% or later lowers it) counts as watched and leaves the row; for a show, its next
  aired episode comes up instead as **Up Next · S2 E5**, played from the start, or opening the show on that episode
  when it isn't in put.io yet. A card removed in a native app stays out here too, until the title is played again.
  Watched episodes and movies are marked ✓ Watched on the title page and in Library.
- **My List**: save anything with ＋; See All page.
- **Recently Added to put.io**, on Home and per kind on Movies and TV.
- **Trending Now**, **Popular Movies**, **Popular TV**, and **Because you watched …**: recommendations from the last
  title you played.
- **Latest Movies / Latest Shows**: MyMoviz's newest.
- **IMDb Watchlist** row when a link is set in Settings.
- **Movies / TV** pages: a featured slider for the kind, Recently Added, **IMDb Top 250** (movies or shows, with
  ranks, marked when already in put.io), Popular, **New on Netflix**, **New on Disney+**, **New Series**,
  **Returning This Week**, **Critically Acclaimed**, Top Rated, and a row per genre.
- **New to Stream** (movies out to stream or buy in your region in the last 45 days) / **New Episodes This Week**.
- **Top 10 on Streaming Today**, **Trending** and **Most Anticipated** from MDBList, with how each title moved.
- **Lists**: MDBList's charts and most liked lists, each with its own page.
- The MDBList rows need your own free MDBList key (Settings → Connected Services). Without one, the pages say
  "Connect MDBList in Settings." with a link. Signing out clears the key.
- Every row has **See all**: a full page of the list, loaded endlessly.
- **First load**: the library is read from put.io and each video matched to TMDB; the matched titles appear as they
  are found, never raw file names, and the result is kept in the browser for next time.

## Titles and people

<img src="images/title.jpg" width="100%" alt="Title page">

- **Title page**: full-bleed art, the age rating (PG-13, TV-Y7, 12A…, for your region), year, runtime, genres, TMDB
  rating, an IMDb link, overview, trailer (YouTube, without cookies), cast and crew with round photos, More Like This.
- **Smart action button**: Get & Watch, Play, or Resume with the time left; "Getting…" while a release is on its way.
- **Versions** for every movie, season and episode.
- **Shows**: seasons, episode list with stills, air dates and ratings, the season's best episode marked, **Get season**,
  and for each episode a ⋯ menu: play, play from the start, and **Choose a Version…**. When put.io has several copies of
  an episode, each is listed.
- **People**: photo, details, biography, Known For, and the full filmography with Movies / Shows filters.
- **In put.io** badge wherever a title already has a file.

## Coming Up

<img src="images/coming-up.jpg" width="100%" alt="Coming Up">

- **Movies**: this weekend's US box office top 10 with grosses (Trakt), In Cinemas Now, and Coming Soon to Cinemas
  with release dates.
- **TV**: next episodes of the shows in your put.io and My List, grouped Today, Tomorrow, weekday, then by date;
  plus Premiering Soon and Returning This Week.

## Search

- **Search** movies, shows and people, with results as you type; recent searches are remembered (the last eight).
- **Search releases for "…"** for anything TMDB doesn't know: your search sources are asked directly and the result opens in
  Versions.

## Surprise Me

<img src="images/surprise.jpg" width="100%" alt="Surprise Me">

- Pick **Movies** or **Series** and a mood: Anything, Laugh, Thrill, Feel good, Mind-bending, Cry, Scare me.
- Tonight's pick is well rated (TMDB 6.5 or better with at least 500 votes), with six alternatives.
- It skips what you've watched here, marked watched, rated, or rated or checked into on IMDb.
- **Seen it** on the pick and on each alternative; when it removes the last pick, Surprise Me rolls again.
- **Shuffle** in the corner.
- A note says when your IMDb ratings are private or the link is a list.
- **Watch This** opens the title page; ＋ adds it to My List.

## Blast from the Past

- Picks from what you've watched to the end: your IMDb ratings and check-ins, and what you played here.
- Favorites first (rated 7 or more, not seen in the last year).
- A note like "You rated it 8 in 2021".
- **Watch Again** plays the title when it is in put.io (the same as Watch This), and opens it otherwise.

## Getting releases

- **Search sources**: the app has no search sites built in. It reads a file named `search-sources.json` in the top
  folder of your put.io, the same file the native app reads. Each source in it can be turned off in Settings. The
  file is read after sign-in, at launch, when the tab comes back to the front (at most once an hour) and on Reload.
  The last good copy is kept in the browser. A mistake in the file keeps that copy and shows the error with its line
  number; one bad source is left out on its own. A source that doesn't answer in 12 seconds is skipped.
- **No file, no sources**: Get, Smart Get and Versions say "No search sources are set up. Add search-sources.json to
  your put.io."
- **Get & Watch**: searches every source that is on at once, picks the best version by your Smart Get rule
  (resolution, largest size, most seeders; never a cinema recording, never one nobody seeds), and sends it to put.io.
  With **One-tap Get** off, it opens Versions instead so you pick.
- **Get says why**: when nothing is sent, it says why in plain words: no source answered, nothing was found, or the
  versions found were all unusable (no seeders, too big, a disc image or fake). Sources that failed are named only
  when nothing usable came back. No screen shows an HTTP code.
- **Season offer**: when an episode isn't available, or has fewer than 5 seeders, the app looks at the whole season.
  If that is better (there is no usable episode, or the season has at least three times the seeders), it asks:
  "Episode 1 isn't available. Download all of Season 1 instead?" The buttons are Download Season, Download Episode
  Anyway (when the episode is only weak), Choose Version and Cancel. The season is sent for that episode, so
  Continue Watching and Up Next find it, and Play opens that episode when it finishes. The player's Next Episode
  never asks.
- **Versions**: the recommended one on top (what Get & Watch would take), the rest grouped by resolution in plain words
  ("Web · Dolby Vision"), a few of each until Show More. A click opens one with its file name, where it was found and
  Get. The buttons for each resolution found (4K, 1080p, 720p, …) take any number of them, or All; the list opens with
  the lowest one set in Settings and everything above it. The same version found on several sources is one row with the
  most seeders any of them reports. For an episode, season packs are listed under **Whole Season**, and sending one uses
  the episode.
- **CAM and low quality**: cinema recordings (CAM, TS), early copies, films far too small for their resolution and line or
  microphone sound are marked and listed last. Get & Watch never takes a cinema recording, and another poor copy only
  when there is nothing better.
- **Marks**: a green check means it is in put.io, an orange clock means it is downloading (with the percent and speed,
  or "Stalled: no peers"), a red exclamation means it failed. They show on episode rows, season buttons and Versions
  rows. A season button shows the check when every episode is in put.io, and a line under the buttons follows a
  season download.
- **Already added**: before sending, the app checks put.io: "Already downloading: 42%." or "Already in your put.io."
  Nothing is sent twice, even when the first one came from another device. If put.io refuses a version, the app says
  so and suggests another.
- **Keep one version**: on by default. Getting another version replaces the one you have. Running downloads of the
  same content are cancelled when you send the new one. When the new one is ready, the old copy goes to put.io's
  Trash, and your place and watched state move to the new file. An old download is deleted whole only when every
  video in it is replaced; otherwise only the old file goes. An old copy is deleted only when the app is sure: a
  season pack counts as the whole season however it was sent, and an older record counts as one only when its name
  shows a season and no episode. The file you are playing is never offered or deleted.
- **Make Room**: when a download doesn't fit, the app shows the downloads that would go and asks once. The ones unseen
  longest go first. Each row says "Last watched 3 months ago" or "Never watched". Nothing you're partway through, on My
  List, playing or still downloading is offered. What goes is put in put.io's Trash; when put.io still counts it there,
  exactly those items are deleted from the Trash too. Settings → Smart Get → **When put.io is full** has Ask first (the
  default), Delete automatically (no question; it then says what went) and Don't make room. "Don't ask again" in the
  question turns on Delete automatically.
- **Transfers**: progress, speed and status in Library; a failed transfer says why and has **Retry** (also on its
  title page). With more than one failed there's **Retry All**: those that need space are asked about once, together.
  A fake isn't retried; it offers another version. A **Ready to watch** toast when done, and a title you asked for
  while its page is open counts down and plays (Auto-play when ready).
- **put.io folders**: downloads go to `Movies` and `TV Series/<Show>/Season N` at the top of put.io (found ignoring
  case, created when missing), or to folders you pick in Settings. Libraries from older builds that used
  `AMDB/Movies` and `AMDB/TV` are merged into these once, per put.io account.

## IMDb

- Settings → IMDb: paste your IMDb profile or watchlist link (the watchlist must be public). Each profile connects its
  own IMDb.
- The watchlist shows as a row on Home and as a full page; every title opens its page with Get & Watch. Read-only.
- Your public ratings and check-ins are read too, every 15 minutes while the tab is open.
- Settings shows Watched, Rated and Last synced, with **Sync Now**.
- A title page shows "★ 8 on IMDb" (read-only) when you haven't rated the title here. Only a movie's own rating
  opens the editor, and shows get only the IMDb line.
- Kids profiles never read IMDb.
- Signing out clears the watch history and the ratings index.

## Library, Files and Trash

- **Library**: every video in Movies, TV Series, your picked folders and loose at the top of put.io, matched to TMDB,
  as posters with filters (All, Movies, TV, Other), a storage meter (used, free, in Trash), transfers in progress,
  Update Now, and delete.
- **Kept in the browser**: opens instantly from the last load, then updates from put.io at your chosen interval
  (Settings) and on demand.
- **Files**: the whole put.io, folder by folder. Play videos, download the original, rename, move, copy, delete,
  create folders, and search every folder at once. **Select** moves, copies or deletes several at a time. Sort by
  name, newest or largest.
- **Trash**: deleted files wait in put.io's trash. Restore them, delete them for good, or Empty Trash to free the
  space.

## Libraries

A library is one place your videos live. put.io, Jellyfin, Plex, a WebDAV server and a folder on this computer all
play in the same app, in one Library, matched to TMDB. Add them in the welcome flow or in Settings → Media Servers.

- **put.io**: the code sign-in. It is optional: with only a Plex or Jellyfin server the app works for one person in
  this browser, with no profiles, no Files or Trash, and no Get. Settings has "Sign In" for put.io, and signing out
  keeps your media servers.
- **Jellyfin**: the server's address, then Quick Connect (a code you approve in Jellyfin) or a username and password.
  Only the access token is kept. Plays through the server's HLS stream, and reports progress and played back to it.
  Intro and credits markers come from the server (Jellyfin 10.10 and later).
- **Plex**: a code at plex.tv/link. The account's servers are listed, each reached over the best address that proves
  who it is (https, including `plex.direct`, first). Hide a server to keep it out of the Library. Plays through
  Plex's HLS stream (a relay is capped at 2 Mbps and 720p), reports progress, and reads intro and credits markers.
- **WebDAV**: an address, and a user name and password if the server wants them. Videos are found by walking the
  server (6 folders deep, 20 000 videos at most). The server has to allow this site (see below).
- **Folders**: a folder on this computer, picked once and kept. Chrome and Edge only; after a reload the row says
  "Allow access" until you press it.

Sidecar subtitles next to a WebDAV or folder video (`Name.en.srt`, `Name.en.vtt`) are offered in the subtitles menu.
Titles in more than one library play from the one you watched last. A server keeps one watch state, so only the main
profile's progress is sent to it; another profile reports nothing.

### What each kind needs

The browser talks to your servers itself. Nothing goes through Arcana's servers, and no password or token is
ever put in a URL.

| Kind | An https address | A plain http address on your network | Needs from the server |
|---|---|---|---|
| Jellyfin | Works everywhere | Chrome and Edge, after "Access other devices on your local network" is allowed; also from the dev server | Nothing (Jellyfin allows browsers by default) |
| Plex | Works everywhere, through each server's `plex.direct` address | The same, for a local address | Nothing (Plex allows browsers) |
| WebDAV | Works, if the server allows this site | The same as Jellyfin | CORS (below) |
| Folder | Not applicable | Not applicable | Chrome or Edge on a computer |

An http address is refused from the https site in Safari and Firefox: "This browser can't reach http:// addresses from a
secure page. Use the server's https:// address." Outside your home network, https is required.

### WebDAV and CORS

Most WebDAV servers don't tell browsers that a page on another site may talk to them, so the browser refuses before
the server sees a request. The server has to answer this site's requests with these headers:

- `Access-Control-Allow-Origin` set to this site's address (the address you open Arcana at);
- `Access-Control-Allow-Methods` including `GET`, `HEAD`, `PROPFIND` and `OPTIONS`;
- `Access-Control-Allow-Headers` including `Authorization`, `Depth`, `Content-Type` and `Range`;
- an answer to the browser's `OPTIONS` check, without needing a sign-in (204).

Replace `https://your-site.example` below with the address of this site. Adding a server tests this and says what
failed. These examples are starting points: check them against your own server's setup.

**rclone**

```bash
rclone serve webdav /path/to/videos --addr :8080 --user alex --pass secret \
  --allow-origin https://your-site.example
```

rclone has `--allow-origin` and it answers the browser's `OPTIONS` check. Whether its CORS headers also cover
`PROPFIND` and `Range` requests hasn't been tested here.

**nginx** (in the `location` that serves WebDAV)

```nginx
add_header Access-Control-Allow-Origin "https://your-site.example" always;
add_header Access-Control-Allow-Methods "GET, HEAD, PROPFIND, OPTIONS" always;
add_header Access-Control-Allow-Headers "Authorization, Depth, Content-Type, Range" always;
add_header Access-Control-Expose-Headers "Content-Range, Content-Length, Accept-Ranges" always;
add_header Access-Control-Max-Age 86400 always;

if ($request_method = OPTIONS) {
    return 204;
}
```

If an upstream behind nginx already adds CORS headers, they are sent twice and the browser refuses them; add them in
one place only.

**Apache** (needs `mod_headers` and `mod_rewrite`). Put this in the `<Location>` or `<Directory>` that has `Dav On`,
next to its `AuthType` lines. Replace the existing `Require` line with the `LimitExcept` block; keep `AuthType`,
`AuthName` and `AuthUserFile`:

```apache
Header always set Access-Control-Allow-Origin "https://your-site.example"
Header always set Access-Control-Allow-Methods "GET, HEAD, PROPFIND, OPTIONS"
Header always set Access-Control-Allow-Headers "Authorization, Depth, Content-Type, Range"
Header always set Access-Control-Expose-Headers "Content-Range, Content-Length, Accept-Ranges"
Header always set Access-Control-Max-Age "86400"

RewriteEngine On
RewriteCond %{REQUEST_METHOD} OPTIONS
RewriteRule ^ - [R=204,L]

<LimitExcept OPTIONS>
    Require valid-user
</LimitExcept>
```

The `RewriteRule` answers `OPTIONS` itself, because mod_dav would otherwise answer it, without these headers. The
`LimitExcept` block asks for a sign-in on every other method, so the browser's `OPTIONS` check gets through without
one.

A server that asks for a password for `OPTIONS` too will fail the check.

### The welcome flow

A browser that has never been used sees a poster wall and "Get started", then "Where are your movies?" with a card for
put.io, Plex, Jellyfin, WebDAV and (in Chrome and Edge) a folder. Add as many as you like. "Start watching" opens Home
with the libraries, and "Just browse for now" opens it without any. Nothing is asked about Get or search sources.

A browser that already has a put.io sign-in, a media server, a library, saved settings or a pending put.io sign-out (revoked) counts as an existing user
and never sees it. In fake mode, `?welcome` shows it anyway.

### The Get gate

Get & Watch, Versions, Get season, an episode's Get, Choose a Version and Smart Get show only while they can work:
put.io is signed in, `search-sources.json` was read from it and at least one source is on, and the profile isn't a
Kids profile. Otherwise they are hidden, not greyed out. A title with no copy and no Get shows neither Play nor Get.

### Known limits

- Plex's `X-Plex-Token` header on the browser's preflight check hasn't been tried against a live server.
- Whether Chrome lets the service worker see http WebDAV video requests (a page can't send a password with a plain
  video address) is unverified.
- How Safari handles media loaded through a service worker is unknown.
- Plex, and WebDAV servers set up for CORS, haven't been tried against live servers; the tests use fakes.
- Folders work only in Chromium on a computer.
- Original-file playback isn't offered for Jellyfin or Plex (see [Not in the web version](#not-in-the-web-version)).
- A WebDAV or folder video plays only if the browser can play its format.

## Playback

- **Streaming**: put.io's HLS stream through hls.js (or the browser's own player where HLS is native, as in Safari).
- **Controls**: scrubber, play/pause, ±10 s skip, speed, audio track, subtitles, Picture in Picture, full screen.
- **Keyboard**: space or K play/pause, ← → skip 10 s, F full screen, M mute, < > speed, G go to time, S skip intro
  (while the button shows), Esc closes.
- **Skip Intro**: a Skip Intro button, bottom right, from where the opening titles start until 2 seconds before they
  end. It stays visible even when the controls have faded. The times come from the video's own chapters when it has
  an intro chapter (read from put.io's original file with small Range requests, nothing is downloaded in full), and
  otherwise from TheIntroDB, for TV episodes. Settings → Playback → **Skip intros automatically** skips them for you
  once per play and shows "Intro skipped" for 3 seconds. A range that isn't plausible (under 5 s or over 300 s, or
  past half the video) is ignored.
- **Go to Time**: press G, or click the elapsed time, and type where to go: `5:30`, `1:05:30`, or a plain number for
  minutes (`45`). A time past the end goes to the end; anything else says "Type a time like 1:05:30, or 45 for 45
  minutes."
- **Controls fade after 3 seconds**, playing or paused. Moving the mouse, a tap on a touch screen, hovering the
  bottom bar and keyboard focus inside the controls bring them back or hold them, as does an open menu or Go to
  Time. They stay up at the end of the video and on an error. A touch or pen tap on the picture shows or hides them
  without pausing; a mouse click on it plays or pauses.
- **Other copies**: switching to another copy of the same movie or episode goes on from where the other copy was
  left ("Resumed at 3:00 from another version · Start over"). put.io is read for every copy (2 s at most).
- **Resume** where you left off, synced with put.io so it continues in the native app too.
- **Next episode**: a Next Episode card near the end with a countdown and Watch Credits; optional auto-play when the
  next episode is in put.io. The countdown waits while the video is paused. The card appears where the credits
  start: a credits chapter when the video has one, else a start learned for that show in this browser (from earlier
  plays), else an estimate from the video's length.
- **Watched** means the last 10% (at most the last 10 minutes) has been reached, or a credits start (a credits chapter
  or a start learned for the show) that is at 80% or later.
- **Errors in plain words**: "put.io couldn't stream this video right now" or "This video can't play in the browser".

## Subtitles

- One Subtitles menu with **put.io's tracks** and **OpenSubtitles** search (with your API key from Settings),
  matching this exact file first when possible.
- **Several languages, in order**: Settings → Subtitles → Subtitle Languages is a list. Subtitles turn on in the
  first of these that a video has; Add Language, Move up, Move down and Remove change the list, and Off turns
  automatic subtitles off.
- **Grouped by language**: the menu lists each language once, and each track says where it comes from (In the File
  or put.io). Tracks with no known language go under Other. Search OpenSubtitles is at the end.
- **Timing**: steps of −5 s, −1 s, −0.5 s, +0.5 s, +1 s and +5 s, with Reset and an "In sync" label, remembered per
  file.
- **Style**: size, background, color and typeface, drawn by the app so it applies to every subtitle; a live preview in
  Settings.
- **Preferred language** from Settings is turned on automatically; your per-file choice (including Off) is remembered,
  and downloaded subtitles are cached so re-watching never spends another download.

## Ratings

- **How was it?**: when you finish a movie or an episode, a card asks how it was, from 1 to 10, once per title and
  profile in this browser. Save keeps the rating, Not now skips it, and "You can turn this off in Settings." says
  where the switch is. A held card waits for the next episode of the same show.
- **In the profile**: ratings are kept in your profile (shared with the native app through put.io), not only in this
  browser. Remove rating takes one back.
- **Rate on IMDb** opens the title's IMDb page in a new tab, as a plain link (not shown in a Kids profile).
- **Your rating** shows on the title page ("★ 8 Your rating") and on episode rows, and Rate…, Change Rating… in the
  menus open the same card.
- **Setting**: Settings → Playback → **Ask for a rating after watching**.

## Settings

Settings is a hub of pages, as in the native app; the open page is in the address (`?page=…`). In a Kids profile,
Settings asks for the PIN first.

- **Playback**: auto-play when ready, auto-play next episode, audio language, Skip intros automatically, Ask for a
  rating after watching.
- **Subtitles**: Subtitle Languages (in order), style with a preview, OpenSubtitles API key.
- **IMDb**: the profile's IMDb watchlist link ("Each profile connects its own IMDb.").
- **Profiles**: the profile in use (Switch profile), Manage Profiles, and Change PIN when a PIN is set.
- **Smart Get**: one-tap Get, quality, max size (a bar: any whole GB up to 80 or no limit, locking on to 5, 10, 20, 40
  and 80), the lowest resolution Versions lists, When put.io is full, and **Keep one version**.
- **Search Sources**: what was read from `search-sources.json` (how many sources and when, or the error), a Reload
  button, and an on/off switch for each source with its last error. Without the file it explains where to put it.
- **Media Servers**: Jellyfin, Plex, WebDAV and folders (see Libraries): add, sign in again, hide, remove. It is
  also where put.io's sign-in lives. "Help" links to WebDAV and CORS.
- **Library**: update automatically, how often (never more often than every 5 minutes), Update Now, last updated.
- **put.io Folders**: Movies and TV folders picked by browsing put.io, season folders, or the defaults.
- **Connected Services**: what the app uses (TMDB, OpenSubtitles, MDBList) and whether each is connected.
- **About**: version and credits, including "Intro times: TheIntroDB (theintrodb.org), community data, used read-only."

## Not in the web version

Things a browser can't do, or that only make sense on a device, stay in the
[native app](https://github.com/Ethos-lab/putio-and-chill): AirPlay, the Apple TV app, iPhone Duo,
offline downloads, Siri, Spotlight, widgets, Live Activities, Control Center, Top Shelf, Ask Chill, episode alerts for followed shows, MDBList ratings, a built-in MDBList key, iCloud My List, Organize
library and Clean Up, and settings shared through iCloud Keychain. Here, personal settings travel with the profile
through put.io, and the rest stay in this browser.

Media servers add a few more:

- **Original-file playback from Jellyfin and Plex.** It would need a token in the video's address. Their HLS streams
  already copy H.264 when they can.
- **Formats a browser can't play**, such as MKV outside Chromium, AVI or DTS audio. Plex and Jellyfin convert; plain
  WebDAV and folder files don't.
- **Folders outside Chromium.** Safari and Firefox can't keep access to a folder.
- **A proxy for media servers**, server artwork (posters stay TMDB's), and SMB or NFS shares (except through a folder
  the operating system mounted and Chromium can pick).
