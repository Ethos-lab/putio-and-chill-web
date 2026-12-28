/** Settings: a hub of pages, like the iPhone app's (account card, then Playback, Smart Get, Library, services).
 * The open page is in the address (?page=…), so Back returns to the hub. */
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useGetGate } from "../components/GetAndWatch";
import { PutioSignInDialog } from "../components/mediaServers/PutioSignInDialog";
import { librariesValue, MEDIA_SERVERS_TEXT } from "../components/mediaServers/text";
import { Group, NavRow, glyphs } from "../components/settings/Controls";
import {
  AboutPage, FoldersPage, IMDbPage, LibraryPage, MediaServersPage, PlaybackPage, ProfilesPage, SearchSourcesPage, ServicesPage, SmartGetPage, SubtitlesPage,
} from "../components/settings/Pages";
import { sizeLimitText } from "../lib/sizeLimit";
import { PutioSignOutConfirm } from "../components/settings/PutioSignOut";
import { TopBar } from "../components/TopBar";
import { bytes } from "../lib/format";
import { profilesValue } from "../lib/profiles/editorRules";
import { isSourceOn, languageName, qualityName, useSettings } from "../lib/settings";
import { useSearchSources, type SourcesStatus } from "../lib/sourcesFile";
import { mediaServers, useMediaServers } from "../lib/mediaServers/store";
import { useAccount } from "../state/hooks";
import { useProfiles } from "../state/profiles";
import { useSession } from "../state/session";
import { NOT_SIGNED_IN_PUTIO } from "../lib/player/playerText";

const pages: Record<string, { title: string; render: () => ReactNode }> = {
  playback: { title: "Playback", render: () => <PlaybackPage /> },
  subtitles: { title: "Subtitles", render: () => <SubtitlesPage /> },
  imdb: { title: "IMDb", render: () => <IMDbPage /> },
  profiles: { title: "Profiles", render: () => <ProfilesPage /> },
  "smart-get": { title: "Smart Get", render: () => <SmartGetPage /> },
  sources: { title: "Search Sources", render: () => <SearchSourcesPage /> },
  "media-servers": { title: MEDIA_SERVERS_TEXT.title, render: () => <MediaServersPage /> },
  library: { title: "Library", render: () => <LibraryPage /> },
  folders: { title: "put.io Folders", render: () => <FoldersPage /> },
  services: { title: "Connected Services", render: () => <ServicesPage /> },
  about: { title: "About", render: () => <AboutPage /> },
};

export function Settings() {
  const [params] = useSearchParams();
  const page = pages[params.get("page") ?? ""];
  return (
    <div className="page">
      <TopBar back />
      <div className="page-body narrow settings">
        {page ? (
          <>
            <div className="settings-page-head">
              <Link to="/settings" className="settings-up small">Settings</Link>
              <h1 className="settings-title">{page.title}</h1>
            </div>
            {page.render()}
          </>
        ) : (
          <Hub />
        )}
      </div>
    </div>
  );
}

function Hub() {
  const s = useSettings();
  const sources = useSearchSources();
  const profiles = useProfiles().snapshot.all;
  const { putio } = useSession();
  // Re-renders when a media server is added or removed (the Media Servers row counts them).
  useMediaServers();
  // Smart Get is only there while Get can work; Search Sources and put.io Folders only with put.io.
  const canGet = useGetGate().canGet;
  const smartGet = s.oneTapGet ? [qualityName(s.smartGet.resolution), s.smartGet.maxSizeGB ? `≤ ${sizeLimitText(s.smartGet.maxSizeGB)}` : ""].filter(Boolean).join(" · ") : "Off";
  // IMDb is the profile's own (its row is beside Playback): Connected Services counts the shared ones.
  const connected = (s.openSubtitlesKey ? 1 : 0) + (s.mdblistKey ? 1 : 0);
  return (
    <>
      <h1 className="display-small">Settings</h1>
      <AccountCard />
      <Group>
        <NavRow page="playback" icon={glyphs.play} color="#3b82f6" label="Playback" value={s.autoPlayNextEpisode ? "Auto-play on" : "Auto-play off"} />
        <NavRow page="subtitles" icon={glyphs.captions} color="#f97316" label="Subtitles" value={subtitleLanguagesValue(s.subtitleLanguages)} />
        <NavRow page="imdb" icon={glyphs.bookmark} color="#f5c518" label="IMDb" value={s.imdbWatchlist ? "Connected" : "Not connected"} />
      </Group>
      {profiles.length > 0 && (
        <Group>
          <NavRow page="profiles" icon={glyphs.people} color="#ec4899" label="Profiles" value={profilesValue(profiles.length)} />
        </Group>
      )}
      {putio && (
        <Group>
          {canGet && <NavRow page="smart-get" icon={glyphs.bolt} color="#eab308" label="Smart Get" value={smartGet} />}
          <NavRow page="sources" icon={glyphs.antenna} color="#a855f7" label="Search Sources" value={sourcesValue(sources, (id) => isSourceOn(s, id))} />
        </Group>
      )}
      <Group>
        <NavRow page="media-servers" icon={glyphs.server} color="#10b981" label={MEDIA_SERVERS_TEXT.title} value={librariesValue(mediaServers.libraryCount(Boolean(putio)))} />
        <NavRow page="library" icon={glyphs.stack} color="#14b8a6" label="Library" value={s.libraryAutoUpdate ? "Updates automatically" : "Manual"} />
        {putio && <NavRow page="folders" icon={glyphs.folder} color="#06b6d4" label="put.io Folders" value={s.moviesFolder || s.tvFolder ? "Custom" : "Default"} />}
      </Group>
      <Group>
        <NavRow page="services" icon={glyphs.link} color="#22c55e" label="Connected Services" value={`${connected} connected`} />
        <NavRow page="about" icon={glyphs.info} color="#6b7280" label="About" />
      </Group>
    </>
  );
}

/** The hub's line for Subtitles: the first language, and how many more. */
function subtitleLanguagesValue(list: readonly string[]): string {
  if (list.length === 0) return "Off";
  const first = languageName(list[0]) ?? list[0];
  return list.length === 1 ? first : `${first} + ${list.length - 1} more`;
}

/** The hub's line for Search Sources: how many are on, or that there are none. */
function sourcesValue(status: SourcesStatus, isOn: (id: string) => boolean): string | undefined {
  if (status.state === "loaded") return status.file.sources.length ? `${status.file.sources.filter((r) => isOn(r.id)).length} on` : "None";
  if (status.state === "none") return "None";
  if (status.state === "error") return "Can't read the file";
  return undefined;
}

/** put.io account: who, how much space, sign out (asks first; inside a Kids profile that's locked, the PIN first).
 * Without put.io: sign in with a code. */
function AccountCard() {
  const session = useSession();
  if (!session.putio) return <SignedOutCard />;
  return <SignedInCard />;
}

function SignedOutCard() {
  const [signingIn, setSigningIn] = useState(false);
  return (
    <section className="settings-account" aria-label="put.io account">
      <div className="settings-account-row">
        <span className="settings-avatar" aria-hidden="true">p</span>
        <div className="settings-text">
          <span className="settings-account-name">{NOT_SIGNED_IN_PUTIO}</span>
        </div>
        <button type="button" className="pill pill-small pill-primary" onClick={() => setSigningIn(true)}>Sign In</button>
      </div>
      {signingIn && <PutioSignInDialog onClose={() => setSigningIn(false)} />}
    </section>
  );
}

function SignedInCard() {
  const account = useAccount().data;
  const [confirming, setConfirming] = useState(false);
  const name = account?.username ?? "put.io";
  const disk = account?.disk;
  const used = disk && disk.size ? Math.min(1, disk.used / disk.size) : 0;
  return (
    <section className="settings-account" aria-label="put.io account">
      <div className="settings-account-row">
        <span className="settings-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
        <div className="settings-text">
          <span className="settings-account-name">{name}</span>
          <span className="muted small">put.io account{account?.mail ? ` · ${account.mail}` : ""}</span>
        </div>
        {!confirming && <button type="button" className="pill pill-small pill-danger" onClick={() => setConfirming(true)}>Sign Out</button>}
      </div>
      {disk && (
        <div className="stack-small">
          <div className="settings-meter" role="meter" aria-label="put.io storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used * 100)}>
            <span style={{ width: `${used * 100}%`, background: used > 0.9 ? "var(--poor)" : "var(--good)" }} />
          </div>
          <span className="muted small">{bytes(disk.used)} of {bytes(disk.size)} used · {bytes(disk.avail)} free</span>
        </div>
      )}
      {confirming && <PutioSignOutConfirm onCancel={() => setConfirming(false)} />}
    </section>
  );
}
