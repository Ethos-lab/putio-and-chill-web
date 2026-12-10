/** Settings' pages (the iPhone app's Settings, minus what only a device can do). Changes apply right away. */
import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { checkMDBListKey } from "../../api/mdblist";
import { parseIMDbRef } from "../../api/lists/imdb";
import { lastSourceError } from "../../api/sources";
import { hasTMDB } from "../../api/tmdb";
import { lineUnder, NO_FILE_TEXT, problemText, sourcesSummary } from "../../lib/searchSourcesView";
import { isSourceOn, cleanLanguages, languageName, languages, moveLanguage, qualityName, setSourceOn, updateSettings, useSettings } from "../../lib/settings";
import { reloadSourcesFile, useSearchSources } from "../../lib/sourcesFile";
import { defaultMoviesPath, defaultTVPath, displayPath } from "../../lib/smartGet";
import { useProfiles } from "../../state/profiles";
import { refreshAllLibraries, useLibrary } from "../../state/hooks";
import { useMediaServers } from "../../lib/mediaServers/store";
import { useSession } from "../../state/session";
import { ChevronRight } from "../Icons";
import { AsyncSaveField, Group, Row, SaveField, SelectRow, ToggleRow, type Option } from "./Controls";
import { Avatar } from "../profiles/Avatar";
import { PinPad } from "../profiles/PinPad";
import { FolderPicker } from "./FolderPicker";
import { SubtitleStyleEditor } from "./SubtitleStyleEditor";

export { MediaServersPage } from "./MediaServersPage";

const IMDbHistoryRows = lazy(() => import("./IMDbHistoryRows").then((m) => ({ default: m.IMDbHistoryRows })));

const languageOptions = (none: string): Option<string | null>[] => [{ value: null, label: none }, ...languages.map((l) => ({ value: l.code, label: l.name }))];
const resolutionOptions = (none: string, list = [4320, 2160, 1080, 720, 480]): Option<number | null>[] => [{ value: null, label: none }, ...list.map((r) => ({ value: r, label: qualityName(r) }))];

export function PlaybackPage() {
  const s = useSettings();
  return (
    <>
      <Group footer="When ready: a video you asked for with Get & Watch starts playing, after a short countdown, once put.io has it. Next episode: a countdown at the end credits, then the next episode plays.">
        <ToggleRow label="Auto-play when ready" checked={s.autoPlayCountdown} onChange={(autoPlayCountdown) => updateSettings({ autoPlayCountdown })} />
        <ToggleRow label="Auto-play next episode" checked={s.autoPlayNextEpisode} onChange={(autoPlayNextEpisode) => updateSettings({ autoPlayNextEpisode })} />
        <SelectRow label="Audio language" description="Picked when the video has this track." value={s.audioLanguage} options={languageOptions("Original")} onChange={(audioLanguage) => updateSettings({ audioLanguage })} />
      </Group>
      <Group footer="Skips the opening titles of TV episodes when their times are known. Otherwise a Skip Intro button shows while they play.">
        <ToggleRow label="Skip intros automatically" checked={s.skipIntros} onChange={(skipIntros) => updateSettings({ skipIntros })} />
      </Group>
      <Group footer="When you finish a movie or an episode, the app asks how it was, once. Your ratings stay in your profile.">
        <ToggleRow label="Ask for a rating after watching" checked={s.askForRating} onChange={(askForRating) => updateSettings({ askForRating })} />
      </Group>
    </>
  );
}

function SubtitleLanguagesGroup() {
  const s = useSettings();
  const list = s.subtitleLanguages;
  const set = (next: string[]) => updateSettings((c) => ({ ...c, subtitleLanguages: cleanLanguages(next) }));
  const addable = languages.filter((l) => !list.includes(l.code));
  return (
    <Group title="Subtitle Languages" footer="Subtitles turn on in the first of these that a video has. Use the arrows to change the order.">
      {list.length === 0 && <Row label="Off" />}
      {list.map((code, i) => (
        <Row key={code} label={languageName(code) ?? code}>
          <span className="language-order" role="group" aria-label={languageName(code) ?? code}>
            <button type="button" className="pill pill-small" aria-label="Move up" disabled={i === 0} onClick={() => set(moveLanguage(list, i, -1))}>↑</button>
            <button type="button" className="pill pill-small" aria-label="Move down" disabled={i === list.length - 1} onClick={() => set(moveLanguage(list, i, 1))}>↓</button>
            <button type="button" className="pill pill-small" onClick={() => set(list.filter((c) => c !== code))}>Remove</button>
          </span>
        </Row>
      ))}
      <SelectRow<string | null> label="Add Language" value={null} options={[{ value: null, label: "Choose…" }, ...addable.map((l) => ({ value: l.code, label: l.name }))]}
        onChange={(code) => { if (code) set([...list, code]); }} />
    </Group>
  );
}

export function SubtitlesPage() {
  const s = useSettings();
  return (
    <>
      <SubtitleLanguagesGroup />
      <SubtitleStyleEditor style={s.subtitleStyle} onChange={(subtitleStyle) => updateSettings({ subtitleStyle })} />
      <Group title="OpenSubtitles" footer="In the player, the subtitles button searches OpenSubtitles when put.io's subtitles are missing or out of sync. Get a free API key at opensubtitles.com → API consumers. The key stays in this browser.">
        {s.openSubtitlesKey ? (
          <Row label="API key" description="Saved">
            <button type="button" className="pill pill-small pill-danger" onClick={() => updateSettings({ openSubtitlesKey: null })}>Remove</button>
          </Row>
        ) : (
          <SaveField label="OpenSubtitles API key" type="password" onSave={(openSubtitlesKey) => updateSettings({ openSubtitlesKey })} />
        )}
      </Group>
    </>
  );
}

const sizeOptions: Option<number | null>[] = [
  { value: 2, label: "2 GB" }, { value: 5, label: "5 GB" }, { value: 10, label: "10 GB" }, { value: 20, label: "20 GB" }, { value: 40, label: "40 GB" }, { value: null, label: "No limit" },
];

export function SmartGetPage() {
  const s = useSettings();
  const rule = s.smartGet;
  return (
    <>
      <Group footer={s.oneTapGet
        ? "Get & Watch sends the release with the most seeders in this quality; when there's none, the nearest lower quality, then higher. Never a camera copy, never one bigger than the size limit, never one nobody seeds."
        : "Get & Watch opens Versions, so you pick the release yourself."}>
        <ToggleRow label="One-tap Get" description="Off: Get & Watch always opens Versions." checked={s.oneTapGet} onChange={(oneTapGet) => updateSettings({ oneTapGet })} />
        <SelectRow label="Quality" value={rule.resolution} options={resolutionOptions("Best there is")} disabled={!s.oneTapGet} onChange={(resolution) => updateSettings({ smartGet: { ...rule, resolution } })} />
        <SelectRow label="Max size" value={rule.maxSizeGB} options={sizeOptions} disabled={!s.oneTapGet} onChange={(maxSizeGB) => updateSettings({ smartGet: { ...rule, maxSizeGB } })} />
      </Group>
      <Group title="Versions" footer="The quality Versions shows first. The others are one tap away.">
        <SelectRow label="Versions list shows" value={s.defaultResolution} options={resolutionOptions("All")} onChange={(defaultResolution) => updateSettings({ defaultResolution })} />
      </Group>
      <Group footer="Offers to delete whole downloads in Movies and TV Series, the ones unseen longest first, and always asks first. Nothing you're watching or saved to My List is ever offered. Off: just says there isn't enough space.">
        <ToggleRow label="Make room on put.io when a download doesn't fit" checked={s.makeRoom} onChange={(makeRoom) => updateSettings({ makeRoom })} />
      </Group>
      <Group>
        <ToggleRow label="Keep one version" description="Getting another version replaces the one you have." checked={s.keepOneVersion} onChange={(keepOneVersion) => updateSettings({ keepOneVersion })} />
      </Group>
    </>
  );
}

/** A message with the line of search-sources.json it's about under it (unless the message already names it). */
function WithLine({ message, line }: { message: string; line?: number }) {
  const where = lineUnder(message, line);
  return <span className="error-text">{message}{where && <><br />{where}</>}</span>;
}

/** Settings → Search Sources: what search-sources.json in the user's put.io gave, each source's switch and last
 * error, and a Reload. */
export function SearchSourcesPage() {
  const s = useSettings();
  const status = useSearchSources();
  const { putioToken } = useSession();
  const [reloading, setReloading] = useState(false);
  async function reload() {
    if (!putioToken) return;
    setReloading(true);
    try {
      await reloadSourcesFile(putioToken, { force: true });
    } finally {
      setReloading(false);
    }
  }
  const reloadButton = (
    <button type="button" className="pill pill-small" disabled={!putioToken || reloading} onClick={() => void reload()}>
      {reloading ? "Reading…" : "Reload from put.io"}
    </button>
  );

  if (status.state === "loaded") {
    const { sources, problems } = status.file;
    return (
      <>
        <Group>
          <Row label={sourcesSummary(status)} description={status.error && <WithLine message={status.error.message} line={status.error.line} />}>{reloadButton}</Row>
        </Group>
        {sources.length > 0 && (
          <Group title="Sources" footer="Get & Watch and Versions ask every source that's on at the same time and show the same version found on several as one, with the most seeders any of them reports. A source that doesn't answer in 12 seconds is skipped.">
            {sources.map((recipe) => {
              const error = lastSourceError(recipe.id);
              return (
                <ToggleRow key={recipe.id} label={recipe.name} checked={isSourceOn(s, recipe.id)} onChange={(on) => setSourceOn(recipe.id, on)}
                  description={<>{recipe.tag}{error && <><br /><span className="error-text">{error}</span></>}</>} />
              );
            })}
          </Group>
        )}
        {problems.length > 0 && (
          <Group title="Left out" footer="These sources have a mistake in search-sources.json and aren't asked. Fix the file in put.io, then Reload.">
            {problems.map((p, i) => <div key={`${p.sourceID ?? ""}-${i}`} className="settings-item error-text small">{problemText(p)}</div>)}
          </Group>
        )}
      </>
    );
  }

  if (status.state === "error") {
    return (
      <Group footer={NO_FILE_TEXT}>
        <Row label="search-sources.json couldn't be read" description={<WithLine message={status.message} line={status.line} />}>{reloadButton}</Row>
      </Group>
    );
  }

  return (
    <Group>
      <div className="settings-item settings-prose">
        <p>{status.state === "unknown" && putioToken ? "Reading search-sources.json from put.io…" : "No search sources are set up."}</p>
        <p className="muted small">{NO_FILE_TEXT}</p>
        {reloadButton}
      </div>
    </Group>
  );
}

const intervalOptions: Option<number>[] = [
  { value: 15, label: "15 minutes" }, { value: 30, label: "30 minutes" }, { value: 60, label: "Hour" }, { value: 360, label: "6 hours" }, { value: 1440, label: "Day" },
];

function ago(time: number): string {
  if (!time) return "Never";
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return new Date(time).toLocaleDateString();
}

export function LibraryPage() {
  const s = useSettings();
  const lib = useLibrary();
  const { putio } = useSession();
  const servers = useMediaServers();
  const [status, setStatus] = useState<string>();
  // put.io or a media server being read.
  const updating = lib.isRefreshing || lib.sourcesRefreshing;
  const canUpdate = Boolean(putio) || servers.jellyfin.length + servers.plexServers.length + servers.webdav.length + servers.folders.length > 0;
  const readAt = Math.max(lib.updatedAt, lib.sourcesReadAt());
  async function updateNow() {
    if (!canUpdate) return;
    const before = lib.entries.length;
    setStatus(undefined);
    await refreshAllLibraries(putio);
    const added = lib.entries.length - before;
    setStatus(added > 0 ? `Updated · ${added} new` : "Up to date");
  }
  return (
    <>
      <Group footer="Your put.io library is kept in this browser so the app opens instantly. With automatic updates on, it checks put.io at this interval while the app is open.">
        <ToggleRow label="Update automatically" checked={s.libraryAutoUpdate} onChange={(libraryAutoUpdate) => updateSettings({ libraryAutoUpdate })} />
        {s.libraryAutoUpdate && (
          <SelectRow label="Check put.io every" value={s.libraryUpdateMinutes} options={intervalOptions} onChange={(libraryUpdateMinutes) => updateSettings({ libraryUpdateMinutes })} />
        )}
      </Group>
      <Group>
        <Row label="Videos" description={lib.isRefreshing ? lib.progressText : undefined}><span className="muted">{lib.entries.length}</span></Row>
        <Row label="Last updated"><span className="muted" aria-live="polite">{updating ? "Updating…" : status ?? ago(readAt)}</span></Row>
        <Row label="Update now" description="Reads Movies, TV Series, your picked folders and the videos at the top of put.io again.">
          <button type="button" className="pill pill-small" disabled={updating || !canUpdate} onClick={() => void updateNow()}>{updating ? "Updating…" : "Update Now"}</button>
        </Row>
      </Group>
    </>
  );
}

export function FoldersPage() {
  const s = useSettings();
  const [picking, setPicking] = useState<"movies" | "tv" | null>(null);
  if (picking === "movies") {
    return <FolderPicker title="Movies Folder" defaultPath={defaultMoviesPath.join("/")} selection={s.moviesFolder} onPick={(moviesFolder) => updateSettings({ moviesFolder })} onDone={() => setPicking(null)} />;
  }
  if (picking === "tv") {
    return <FolderPicker title="TV Folder" defaultPath={defaultTVPath.join("/")} selection={s.tvFolder} onPick={(tvFolder) => updateSettings({ tvFolder })} onDone={() => setPicking(null)} />;
  }
  const custom = s.moviesFolder !== null || s.tvFolder !== null;
  return (
    <>
      <Group footer={`New downloads go to ${displayPath(s, "movie", "")} and ${displayPath(s, "tv", "Show", 1)}. Your library shows Movies, TV Series and the folders picked here, plus videos at the top of your put.io; Files shows everything.`}>
        <Row label="Movies" description={s.moviesFolder?.path ?? defaultMoviesPath.join("/")}>
          <button type="button" className="pill pill-small" aria-label="Change the movies folder" onClick={() => setPicking("movies")}>Change</button>
        </Row>
        <Row label="TV shows" description={s.tvFolder?.path ?? defaultTVPath.join("/")}>
          <button type="button" className="pill pill-small" aria-label="Change the TV folder" onClick={() => setPicking("tv")}>Change</button>
        </Row>
        <ToggleRow label="Season folders" description="Episodes go into “Season N” inside the show's folder." checked={s.seasonFolders} onChange={(seasonFolders) => updateSettings({ seasonFolders })} />
      </Group>
      {custom && (
        <Group footer="Files already in put.io stay where they are.">
          <Row label="Use the default folders" description="Movies and TV Series at the top of your put.io, as in the iPhone app.">
            <button type="button" className="pill pill-small" onClick={() => updateSettings({ moviesFolder: null, tvFolder: null })}>Reset</button>
          </Row>
        </Group>
      )}
    </>
  );
}

/** Settings → Profiles: the profile in use, Who's watching? and Manage Profiles. */
export function ProfilesPage() {
  const { active, snapshot, controller, kidsAge } = useProfiles();
  const [changingPin, setChangingPin] = useState(false);
  // The parent PIN that guards Kids profiles (from an ordinary profile only).
  const showsChangePin = controller?.kidsPinState() === "set" && kidsAge === undefined;
  return (
    <>
    <Group>
      {active && (
        <Link className="settings-item settings-nav" to="/profiles">
          <Avatar profile={active} photo={snapshot.photos.get(active.id)} size={40} />
          <span className="settings-text">
            <span className="strong">{active.name}</span>
            <span className="muted small">Switch profile</span>
          </span>
          <ChevronRight size={16} />
        </Link>
      )}
      <Link className="settings-item settings-nav" to="/profiles?manage=1">
        <span className="strong settings-nav-label">Manage Profiles</span>
        <ChevronRight size={16} />
      </Link>
      {showsChangePin && (
        <button type="button" className="settings-item settings-nav" onClick={() => setChangingPin(true)}>
          <span className="strong settings-nav-label">Change PIN</span>
          <ChevronRight size={16} />
        </button>
      )}
    </Group>
    {changingPin && <PinPad purpose="change" frame="dialog" onDone={() => setChangingPin(false)} onCancel={() => setChangingPin(false)} />}
    </>
  );
}

/** Settings → IMDb: the profile's own watchlist link. */
export function IMDbPage() {
  const s = useSettings();
  const [imdbProblem, setIMDbProblem] = useState<string>();
  return (
    <>
      <Group footer="Each profile connects its own IMDb. Your IMDb watchlist shows on Home. Paste the link to your watchlist or profile (IMDb app: Watchlist → Share → Copy link). It must be public: on imdb.com, Watchlist → Edit → Privacy → Public. Your public ratings and check-ins tell Surprise me what you've watched, and Blast from the past picks from them. The app only reads.">
        {s.imdbWatchlist ? (
          <>
            <Row label="IMDb watchlist" description={s.imdbWatchlist}>
              <button type="button" className="pill pill-small pill-danger" onClick={() => updateSettings({ imdbWatchlist: null })}>Disconnect</button>
            </Row>
            <Suspense fallback={null}><IMDbHistoryRows link={s.imdbWatchlist} /></Suspense>
          </>
        ) : (
          <SaveField label="IMDb profile or watchlist link" type="url" onSave={(text) => {
            // The same reading Home uses: a watchlist, list or profile link, or a bare ur…/ls… id.
            const ok = Boolean(parseIMDbRef(text));
            setIMDbProblem(ok ? undefined : "That isn't an IMDb watchlist, list or profile link.");
            if (!ok) return false;
            updateSettings({ imdbWatchlist: text });
          }} />
        )}
        {imdbProblem && <div className="settings-item error-text small" role="alert">{imdbProblem}</div>}
      </Group>
    </>
  );
}

export function ServicesPage() {
  const s = useSettings();
  const [mdbProblem, setMDBProblem] = useState<string>();
  return (
    <>
      <Group title="Catalog and subtitles">
        <Row label="TMDB" description="Titles, artwork, cast and recommendations."><span className="muted">{hasTMDB ? "Built in" : "Missing"}</span></Row>
        <Row label="OpenSubtitles" description="Set the API key in Subtitles."><span className="muted">{s.openSubtitlesKey ? "Connected" : "Not connected"}</span></Row>
      </Group>
      <Group title="Charts and lists" footer="MDBList's charts and lists show on Movies and TV with your own free API key from mdblist.com. The key stays in this browser.">
        {s.mdblistKey ? (
          <Row label="MDBList" description="Charts and lists on Movies and TV.">
            <span className="muted">Connected</span>
            <button type="button" className="pill pill-small pill-danger" onClick={() => { setMDBProblem(undefined); updateSettings({ mdblistKey: null }); }}>Remove</button>
          </Row>
        ) : (
          <>
            <Row label="MDBList" description="Charts and lists on Movies and TV."><span className="muted">Not connected</span></Row>
            <AsyncSaveField label="MDBList API key" type="password" onChange={() => setMDBProblem(undefined)} onSave={async (key) => {
              const result = await checkMDBListKey(key).then((ok) => (ok ? "ok" : "refused"), () => "unreachable");
              setMDBProblem(result === "ok" ? undefined : result === "refused" ? "MDBList didn't accept that key." : "Couldn't reach MDBList. Try again.");
              if (result !== "ok") return false;
              updateSettings({ mdblistKey: key });
              return true;
            }} />
          </>
        )}
        {mdbProblem && <div className="settings-item error-text small" role="alert">{mdbProblem}</div>}
      </Group>
    </>
  );
}

export function AboutPage() {
  return (
    <Group>
      <div className="settings-item settings-prose">
        <p><span className="strong">Putio & Chill</span> for the web: pick a movie or show, send it to put.io, and watch it in the browser.</p>
        <p className="muted small">Movie and show data from TMDB. Versions come from the search sources in search-sources.json in your put.io, turned on in Settings → Search Sources; this site's small proxy asks them for you and reaches only the addresses in your own file. Videos stream from your put.io.</p>
        <p className="muted small">Intro times: TheIntroDB (theintrodb.org), community data, used read-only.</p>
        <p className="muted small">Your put.io sign-in, API keys and settings are kept only in this browser.</p>
      </div>
    </Group>
  );
}
