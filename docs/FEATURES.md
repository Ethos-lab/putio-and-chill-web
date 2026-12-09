# Features

Everything the web version of Putio & Chill does, by area. It is a port of the
[native app](https://github.com/AmirhosseinKhanlari/putio-and-chill) for iPhone, iPad and Apple TV; the last section
lists what the web version leaves out.

- [Getting started](#getting-started)
- [Home and browsing](#home-and-browsing)
- [Titles and people](#titles-and-people)
- [Coming Up](#coming-up)
- [Search](#search)
- [Surprise Me](#surprise-me)
- [Getting releases](#getting-releases)
- [IMDb Watchlist](#imdb-watchlist)
- [Library, Files and Trash](#library-files-and-trash)
- [Playback](#playback)
- [Subtitles](#subtitles)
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

## Home and browsing

<img src="images/home.jpg" width="100%" alt="Home">

- **Featured slider**: trending titles with full-bleed art, year, rating and actions; advances every nine seconds.
- **Surprise me** card right under it.
- **Continue Watching**: one card per movie or show, with the time left, from put.io's own watch positions. A video
  watched to 95% (or to the credits, if they start first) counts as watched and leaves the row; for a show, its next
  aired episode comes up instead as **Up Next · S2 E5**, played from the start, or opening the show on that episode
  when it isn't in put.io yet. Watched episodes and movies are marked ✓ Watched on the title page and in Library.
- **My List**: save anything with ＋; See All page.
- **Recently Added to put.io**, on Home and per kind on Movies and TV.
- **Trending Now**, **Popular Movies**, **Popular TV**, and **Because you watched …**: recommendations from the last
  title you played.
- **Latest Movies / Latest Shows**: MyMoviz's newest.
- **IMDb Watchlist** row when a link is set in Settings.
- **Movies / TV** pages: a featured slider for the kind, Recently Added, **IMDb Top 250** (movies or shows, with
  ranks, marked when already in put.io), Popular, **New on Netflix**, **New on Disney+**, **New Series**,
  **Returning This Week**, **Critically Acclaimed**, Top Rated, and a row per genre.
- Every row has **See all**: a full page of the list, loaded endlessly.
- **First load**: the library is read from put.io and each video matched to TMDB; the matched titles appear as they
  are found, never raw file names, and the result is kept in the browser for next time.

## Titles and people

<img src="images/title.jpg" width="100%" alt="Title page">

- **Title page**: full-bleed art, year, runtime, genres, TMDB rating, an IMDb link, overview, trailer (YouTube,
  without cookies), cast and crew with round photos, More Like This.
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
- Tonight's pick is well rated (TMDB 6.5 or better with at least 500 votes), with six alternatives and **Shuffle**.
- **Watch This** opens the title page; ＋ adds it to My List.

## Getting releases

- **Search sources**: the app has no search sites built in. It reads a file named `search-sources.json` in the top
  folder of your put.io, the same file the native app reads. Each source in it can be turned off in Settings. The
  file is read after sign-in, at launch, when the tab comes back to the front (at most once an hour) and on Reload.
  The last good copy is kept in the browser. A mistake in the file keeps that copy and shows the error with its line
  number; one bad source is left out on its own. A source that doesn't answer in 12 seconds is skipped.
- **No file, no sources**: Get, Smart Get and Versions say "No search sources are set up. Add search-sources.json to
  your put.io."
- **Get & Watch**: searches every source that is on at once, picks the best version by your Smart Get rule
  (resolution, largest size, most seeders; never a camera copy, never one nobody seeds), and sends it to put.io.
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
- **Versions**: every version found, best first, with a quality filter (4K / 1080p / 720p / …, only the qualities
  found), seeders, size and source; the same version found on several sources is one row with the most seeders any
  of them reports. For an episode, season packs are listed under **Whole season**, and sending one uses the episode.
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
- **Make Room**: when a download doesn't fit, the app offers to delete whole downloads. The ones unseen longest go
  first. Each row says "Last watched 3 months ago" or "Never watched". Nothing you're partway through, on My List,
  playing or still downloading is offered, and nothing is deleted before you confirm.
- **Transfers**: progress, speed and status in Library; a failed transfer says why. A **Ready to watch** toast when
  done, and a title you asked for while its page is open counts down and plays (Auto-play when ready).
- **put.io folders**: downloads go to `Movies` and `TV Series/<Show>/Season N` at the top of put.io (found ignoring
  case, created when missing), or to folders you pick in Settings. Libraries from older builds that used
  `AMDB/Movies` and `AMDB/TV` are merged into these once, per put.io account.

## IMDb Watchlist

- Settings → Connected Services → IMDb: paste your IMDb profile or watchlist link (the watchlist must be public).
- The watchlist shows as a row on Home and as a full page; every title opens its page with Get & Watch. Read-only.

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

## Playback

- **Streaming**: put.io's HLS stream through hls.js (or the browser's own player where HLS is native, as in Safari).
- **Controls**: scrubber, play/pause, ±10 s skip, speed, audio track, subtitles, Picture in Picture, full screen.
- **Keyboard**: space or K play/pause, ← → skip 10 s, F full screen, M mute, < > speed, Esc closes.
- **Resume** where you left off, synced with put.io so it continues in the native app too.
- **Next episode**: a Next Episode card near the end with a countdown and Watch Credits; optional auto-play when the
  next episode is in put.io. The countdown waits while the video is paused.
- **Errors in plain words**: "put.io couldn't stream this video right now" or "This video can't play in the browser".

## Subtitles

- One Subtitles menu with **put.io's tracks** and **OpenSubtitles** search (with your API key from Settings),
  matching this exact file first when possible.
- **Timing**: show earlier or later in 0.5 s steps, remembered per file.
- **Style**: size, background, color and typeface, drawn by the app so it applies to every subtitle; a live preview in
  Settings.
- **Preferred language** from Settings is turned on automatically; your per-file choice (including Off) is remembered,
  and downloaded subtitles are cached so re-watching never spends another download.

## Settings

Settings is a hub of pages, as in the native app; the open page is in the address (`?page=…`).

- **Playback**: auto-play when ready, auto-play next episode, audio language.
- **Subtitles**: language, style with a preview, OpenSubtitles API key.
- **Smart Get**: one-tap Get, quality, max size, the quality Versions shows first, Make Room, and **Keep one
  version**.
- **Search Sources**: what was read from `search-sources.json` (how many sources and when, or the error), a Reload
  button, and an on/off switch for each source with its last error. Without the file it explains where to put it.
- **Library**: update automatically, how often (never more often than every 5 minutes), Update Now, last updated.
- **put.io Folders**: Movies and TV folders picked by browsing put.io, season folders, or the defaults.
- **Connected Services**: IMDb watchlist link.
- **About**.

## Not in the web version

Things a browser can't do, or that only make sense on a device, stay in the
[native app](https://github.com/AmirhosseinKhanlari/putio-and-chill): offline downloads, Siri, Spotlight, widgets,
Live Activities, Control Center, Top Shelf, Ask Chill, new-episode notifications, MDBList ratings (Rotten Tomatoes,
Metacritic, Letterboxd), Organize library and Clean Up, and settings shared through iCloud Keychain. Settings here are
per browser.
