import { useQuery, useQueryClient } from "@tanstack/react-query";
import Hls from "hls.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { Episode } from "../api/tmdb";
import { defaultCaption, playPath, titlePath } from "../components/Cards";
import { Back10, CloseIcon, Forward10, FullscreenIcon, InfoIcon, PauseIcon, PipIcon, PlayIcon, SubtitlesIcon } from "../components/Icons";
import { AudioIcon, ChoiceMenu, SPEEDS, speedText } from "../components/player/ChoiceMenu";
import { GoToTime } from "../components/player/GoToTime";
import { seekTarget } from "../lib/player/timeEntry";
import { nextUpCardState } from "../components/player/nextUp";
import { NotAvailable } from "../components/NotAvailable";
import { NextUpCard } from "../components/player/NextUpCard";
import { SkipIntro } from "../components/player/SkipIntro";
import { SubtitleMenu } from "../components/player/SubtitleMenu";
import { SubtitleOverlay, useVideoFrame } from "../components/player/SubtitleOverlay";
import { useSubtitles } from "../components/player/useSubtitles";
import { clock } from "../lib/format";
import { CONTROLS_FADE_MS, focusHoldAfterBlur, isKeyboardFocus, mayFade, noHolds, pictureTap, type FadeHolds } from "../lib/player/controlsFade";
import { fileChapters, toMarks, type FileChapter } from "../lib/player/chapters";
import { watchedFrom } from "../lib/player/credits";
import { learnedLength, recordCreditsSample } from "../lib/player/creditsMemory";
import { CreditsTracker } from "../lib/player/creditsTracker";
import { browserIntroCache } from "../lib/player/introCache";
import { IntroTracker } from "../lib/player/introTracker";
import { markChaptersKnown, nextIntroUI, SKIPPED_NOTICE_MS, theIntroLookup, type IntroUI } from "../lib/player/introUI";
import { playedNow, reachedWatchedThisPlay, titleLine } from "../lib/player/ratingAsk";
import { startLanded } from "../lib/player/startGate";
import { titleKey } from "../lib/profiles/titleMarks";
import { matchRef } from "../lib/kids/kidsAccess";
import { attachStream, nativeAudio, streamFailure } from "../lib/player/attachStream";
import { sourceKeyOf } from "../lib/library";
import { nextEpisode } from "../lib/player/nextEpisode";
import { askFolderAccess, openPlay } from "../lib/player/openPlay";
import { FOLDER_ACCESS_TEXT, GONE_TEXT, NOT_SIGNED_IN_PUTIO } from "../lib/player/playerText";
import type { PlaySource } from "../lib/player/playSource";
import { readResume } from "../lib/player/resumeRead";
import { reportSave } from "../lib/player/sourceReports";
import { positionSync } from "../lib/positionSync";
import { notePlaying } from "../lib/nowPlaying";
import { accountEpoch } from "../lib/signOut";
import { useSettings } from "../lib/settings";
import { reachedWatched, STARTED_SECONDS } from "../lib/watched";
import { entryItem, refreshAllLibraries, useLibrary } from "../state/hooks";
import { useKids } from "../state/kids";
import { useProfiles } from "../state/profiles";
import { cancelPlayerClose, playerClosed } from "../state/ratingPrompt";
import { useSession } from "../state/session";

const SAVE_EVERY = 10;
/** How long "Resumed at … · Start over" stays once playback starts. */
const RESUME_NOTICE_MS = 8000;

type Menu = "subtitles" | "audio" | "speed";

/** One screen per file: playing the next episode starts fresh (subtitles, audio, resume notice). */
export function Player() {
  const { fileID } = useParams();
  const id = Number(fileID);
  const kids = useKids();
  const lib = useLibrary();
  // A Kids profile plays only a file whose title it may see (never an unmatched one), however it was opened. Once a
  // file is let through it stays so while this screen is open: a library update mid-play doesn't stop it.
  const allowed = useRef<string>();
  const pass = `${kids.age}:${id}`;
  if (kids.active && allowed.current !== pass) {
    const entry = lib.entries.find((e) => e.id === id);
    const access = entry ? kids.access(matchRef(entry.match)) : lib.isRefreshing || !lib.updatedAt ? "checking" : "hidden";
    if (access === "hidden") return <NotAvailable />;
    if (access === "checking") return <div className="player" />;
    allowed.current = pass;
  }
  return <PlayerScreen key={fileID} id={id} />;
}

function PlayerScreen({ id }: { id: number }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // put.io is optional: a media server's video plays without it. Its ids are < 0, put.io's >= 0.
  const { putio } = useSession();
  const putioRef = useRef(putio);
  putioRef.current = putio;
  const settings = useSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const lib = useLibrary();
  const entry = lib.entries.find((e) => e.id === id);
  const file = useQuery({ queryKey: ["file", id], queryFn: () => putio!.file(id), staleTime: 0, enabled: Boolean(putio) && id >= 0 });
  // Keep one version never deletes the file open here.
  useEffect(() => notePlaying(id), [id]);

  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const topBar = useRef<HTMLDivElement>(null);
  const centerBar = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls>();
  const lastSaved = useRef(0);
  /** Marked watched on the way to the next episode: the save as this player closes mustn't undo it. */
  const finished = useRef(false);
  // For "How was it?": this play reached watched; the title was watched before; Next Episode is starting.
  const sawWatched = useRef(false);
  const watchedBefore = useRef(lib.isWatched(id));
  const nextStarting = useRef(false);
  const openedAt = useRef(Date.now());
  /** The last position and length seen while the video was live (the cleanups run after the stream is torn down). */
  const lastSeen = useRef({ position: 0, duration: 0 });
  const noteSeen = useCallback((el: HTMLVideoElement) => {
    if (Number.isFinite(el.duration) && el.duration > 0) lastSeen.current = { position: el.currentTime, duration: el.duration };
  }, []);
  /** The account this player opened in: after a sign-out it saves nothing (lib/signOut.ts). */
  const epoch = useRef(accountEpoch());
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [chrome, setChrome] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // What plays this file (lib/player/playSource.ts, lazy): put.io's stream, or its media server's. Built once per file:
  // put.io's at once, a server's when its entry is known. The main profile's reports go to the server.
  const [play, setPlay] = useState<PlaySource>();
  const playRef = useRef(play);
  playRef.current = play;
  const isMainRef = useRef(lib.followsSharedWatchState);
  isMainRef.current = lib.followsSharedWatchState;
  const playable = id >= 0 ? Boolean(putio) : Boolean(entry);
  useEffect(() => {
    if (!playable) return;
    let live = true;
    void openPlay(entry, id, { putio, isMain: () => isMainRef.current }).then((opened) => {
      if (!live) return;
      if ("play" in opened) setPlay(opened.play); else setError(opened.error);
    });
    return () => { live = false; };
    // Once per file: the entry arriving late (a server's) or put.io's session arriving starts it; a library update
    // mid-play doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, playable]);
  // A folder the browser must be asked about again ("Allow access"); each grant tries the stream again.
  const [needsAccess, setNeedsAccess] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Until it plays: no put.io session (gone once one arrives), or a server's file the library no longer has.
  const waiting = play ? null : id >= 0 ? (putio ? null : NOT_SIGNED_IN_PUTIO) : !entry && !lib.sourcesRefreshing ? GONE_TEXT : null;
  const shownError = error ?? waiting ?? (needsAccess ? FOLDER_ACCESS_TEXT.needed : null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const menuRef = useRef<Menu | null>(null);
  menuRef.current = menu;
  const [resumedFrom, setResumedFrom] = useState(0);
  const [resumedFromCopy, setResumedFromCopy] = useState(false);
  const [resumeNotice, setResumeNotice] = useState(false);
  const [audio, setAudio] = useState<{ labels: string[]; index: number }>({ labels: [], index: -1 });
  const [rate, setRate] = useState(1);
  const [ended, setEnded] = useState(false);
  const [creditsDismissed, setCreditsDismissed] = useState(false);
  const [pip, setPip] = useState(false);
  const [goToTime, setGoToTime] = useState(false);
  const goToTimeRef = useRef(false);
  goToTimeRef.current = goToTime;
  const pipRef = useRef(false);
  pipRef.current = pip;
  const [scrubbing, setScrubbing] = useState(false);
  // What holds the controls up (controlsFade.ts); focusInside and pointerOverControls are kept across renders.
  const holds = useRef<FadeHolds>(noHolds);
  holds.current = { ...holds.current, menuOpen: menu !== null, goToTimeOpen: goToTime, scrubbing, ended, error: shownError !== null };
  const chromeRef = useRef(chrome);
  chromeRef.current = chrome;
  const lastPointer = useRef("mouse");
  // Hovering a bar with a mouse holds the controls up.
  const holdPointer = {
    onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => { if (e.pointerType === "mouse") holds.current.pointerOverControls = true; poke(); },
    onPointerLeave: () => { holds.current.pointerOverControls = false; poke(); },
  };
  const inControls = (el: EventTarget | null) => el instanceof Element && el.closest(".player-top, .player-bottom, .player-center") !== null;

  // The file's chapters are read as the player opens and never delay it; the marks follow the running time.
  const [fileMarks, setFileMarks] = useState<FileChapter[]>([]);
  const [chaptersKnown, setChaptersKnown] = useState(false); // TheIntroDB is asked once this is true.
  const fileName = entry?.name ?? file.data?.name;
  // Read through a ref: the details arriving must not restart a read that is already under way.
  const contentTypeRef = useRef(file.data?.content_type);
  contentTypeRef.current = file.data?.content_type;
  // The play source says how to read the file (put.io's original, a server's file with its sign-in, a folder's File);
  // none means no chapters. The cache is keyed by the (web) id, so put.io's and the servers' never meet.
  useEffect(() => {
    if (!fileName || !play) return;
    let live = true;
    const abort = new AbortController();
    void (async () => {
      const access = await play.chapters();
      if (!access || !live) return;
      const list = await fileChapters({ id, name: fileName, contentType: contentTypeRef.current }, access.originalURL, access.fetch, undefined, abort.signal);
      if (live) setFileMarks(list);
    })()
      .catch(() => {})
      .finally(() => { if (live) setChaptersKnown(true); });
    return () => { live = false; abort.abort(); };
    // `attempt`: a folder allowed again is read again.
  }, [id, fileName, play, attempt]);
  // No file name to read chapters from (the file can't be found): nothing will be read, so they are known.
  useEffect(() => { if (!fileName && file.isError) setChaptersKnown(true); }, [fileName, file.isError]);
  const marks = useMemo(() => toMarks(fileMarks, duration || entry?.duration), [fileMarks, duration, entry?.duration]);
  const marksRef = useRef(marks);
  marksRef.current = marks;
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const activeID = useProfiles().active?.id ?? "";
  const activeIDRef = useRef(activeID);
  activeIDRef.current = activeID;
  const queryClient = useQueryClient();
  useEffect(() => { cancelPlayerClose(id); }, [id]);
  // Another file (Next Episode): what was seen belongs to the last one.
  useEffect(() => { lastSeen.current = { position: 0, duration: 0 }; }, [id]);

  // Where the credits start: the video's chapters, this show's learned timing, else an estimate.
  const [credits] = useState(() => new CreditsTracker());
  // Started again if the entry shows up late or its show changes (start() begins afresh).
  const match = entry?.match;
  const isEpisode = match?.kind === "tv" && match.episode !== undefined;
  const showID = match?.tmdbID;
  // A Plex or Jellyfin item's markers come from its server (asked once per item: the source shares them).
  useEffect(() => {
    credits.start({ source: play?.markers?.source, itemID: play?.markers?.itemID, isEpisode, learned: isEpisode && showID !== undefined ? learnedLength(showID) : undefined });
    return () => credits.cancel();
  }, [credits, isEpisode, showID, play]);
  // The marker hold, followed: the Next Episode card shows the moment it ends.
  const subscribeHold = useCallback((listener: () => void) => credits.subscribe(listener), [credits]);
  const holding = useSyncExternalStore(subscribeHold, credits.holding);
  // The intro: chapters, then TheIntroDB. Started again with the credits (a late entry), its chapters known again after.
  const [intro] = useState(() => new IntroTracker({ lookup: theIntroLookup(), cache: browserIntroCache }));
  const season = match?.season, episodeNumber = match?.episode;
  const [introUI, setIntroUI] = useState<IntroUI>(null);
  const introUIRef = useRef(introUI);
  introUIRef.current = introUI;
  const introNotice = useRef<number>();
  /** Where the resume seek goes: nothing is offered or skipped before the play gets there. */
  const resumeTarget = useRef<number>();
  const landed = useRef(false);
  useEffect(() => {
    intro.start({ source: play?.markers?.source, itemID: play?.markers?.itemID, show: isEpisode ? showID : undefined, season, episode: episodeNumber, duration: entryRef.current?.duration });
    return () => intro.cancel();
  }, [intro, isEpisode, showID, season, episodeNumber, play]);
  useEffect(() => {
    if (chaptersKnown) markChaptersKnown(intro, video.current?.duration ?? NaN, marksRef.current);
  }, [intro, chaptersKnown, isEpisode, showID, season, episodeNumber, play]);
  useEffect(() => () => window.clearTimeout(introNotice.current), []);
  const start = duration ? credits.resolve(duration, marks) : undefined;
  const watchedPoint = watchedFrom(start);
  const watchedPointRef = useRef<number>();
  watchedPointRef.current = watchedPoint;
  /** Where this play started (resume point), so a resume-and-close teaches nothing. */
  const playStartedAt = useRef(0);

  const next = nextEpisode(lib.entries, entry, (copies) => lib.bestCopy(copies));
  const item = entry ? entryItem(entry) : undefined;
  const title = entry ? (entry.match?.title ?? entry.name) : file.data?.name ?? "";
  const subtitle = entry?.match?.kind === "tv" ? defaultCaption(entry).replace(`${entry.match.title} · `, "") : entry?.match?.year ? String(entry.match.year) : "";
  // The play source's tracks (put.io's, or a media server's); none are listed or restored before it's known.
  const subs = useSubtitles({ fileID: id, fileName: entry?.name ?? file.data?.name, entry, provider: play?.subtitles, settings, searching: menu === "subtitles" });

  // Start: the stream from where you left off (or ?from=0 to start over). Where you left off is asked of the source
  // first (briefly), in case another device moved on; the newest position wins, else the one known here. put.io's
  // through positionSync (its own copies of the title too); a Plex or Jellyfin server's own, the main profile only.
  const from = params.get("from");
  const [positionChecked, setPositionChecked] = useState(from !== null);
  useEffect(() => {
    if (from !== null || !play) return;
    let live = true;
    const controller = new AbortController();
    void readResume(play, id, entry, controller.signal, {
      lib, putio, fetchAll: (client, ids, ms) => positionSync.fetchAll(client, ids, ms),
      stillCurrent: () => live && epoch.current === accountEpoch(),
    }).then(() => { if (live) setPositionChecked(true); });
    return () => { live = false; controller.abort(); };
    // Once per file, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, play]);
  const resume = from === null && entry ? lib.resumeForTitleOf(entry) : undefined;
  const startAt = from !== null ? Number(from)
    : resume ? resume.seconds : lib.position(id)?.seconds ?? (lib.followsSharedWatchState ? file.data?.start_from ?? 0 : 0);
  // Once ready for this file it stays so: a refresh dropping the entry mid-play doesn't stop the video.
  const readyOnce = useRef(false);
  if (positionChecked && play && (entry || file.data)) readyOnce.current = true;
  const ready = readyOnce.current;
  useEffect(() => {
    const el = video.current;
    if (!el || !ready || !play) return;
    const resumeAt = startAt >= 30 ? startAt : 0;
    setResumedFrom(resumeAt);
    setResumedFromCopy(resumeAt > 0 && resume?.fromCopy !== undefined);
    setResumeNotice(resumeAt > 0);
    lastSaved.current = resumeAt;
    playStartedAt.current = resumeAt;
    resumeTarget.current = resumeAt || undefined;
    play.reporter.startsAt(resumeAt);
    let live = true;
    let cleanup = () => {};
    const abort = new AbortController();
    void play.stream(abort.signal).then((stream) => {
      if (!live) {
        if (stream.type === "file") stream.release?.();
        return;
      }
      cleanup = attachStream(el, stream, {
        play, resumeAt, preferredAudio: () => settingsRef.current.audioLanguage,
        onError: (text) => { if (live) setError(text); }, onAudio: setAudio, onBlocked: () => setChrome(true),
        onHls: (player) => { hlsRef.current = player; },
      }, Hls);
    }, (e: unknown) => {
      if (!live) return;
      const failure = streamFailure(e, play.name);
      if (failure.kind === "access") setNeedsAccess(true);
      else if (failure.kind === "message") setError(failure.text);
    });
    return () => { live = false; abort.abort(); cleanup(); };
    // Restart only for another file, or after access was allowed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ready, play, attempt]);

  /** "Allow access" pressed: the browser is asked inside this click; allowed, the stream starts again and the folder
   * is read again (Settings shows it readable). */
  const allowAccess = useCallback(() => {
    void askFolderAccess(play?.allowAccess).then((answer) => {
      setNeedsAccess(false);
      if (answer !== "granted") { setError(answer); return; }
      setAttempt((n) => n + 1);
      const e = entryRef.current;
      if (e?.source) void refreshAllLibraries(undefined, { only: sourceKeyOf(e) });
    });
  }, [play]);

  /** A Plex, Jellyfin, WebDAV or folder play (not put.io's): what its server hears goes through its reporter. */
  const sourcePlay = useCallback(() => {
    const p = playRef.current;
    return p && p.kind !== "putio" ? p : undefined;
  }, []);

  // Saving the position (and how long the video is, for the watched bars): to put.io through positionSync, or here
  // and to the media server (native PlaybackSession). `closing`: the player is closing or the page going away, so the
  // server hears "stopped". Stable for the file (put.io through a ref): its cleanup below runs only at the close.
  const save = useCallback((force = false, el: HTMLVideoElement | null = video.current, closing = false) => {
    if (epoch.current !== accountEpoch()) return;
    const source = sourcePlay();
    // Marked watched on the way to the next episode: the server keeps it watched.
    if (finished.current) { if (closing) source?.reporter.closed(0); return; }
    const now = playedNow(el, lastSeen.current);
    const length = now.duration;
    const position = Math.floor(now.position);
    if (!length) { if (closing) source?.reporter.closed(position); return; }
    if (!force && Math.abs(position - lastSaved.current) < SAVE_EVERY) return;
    lastSaved.current = position;
    // The play goes into the person's watch log (other devices see it), then the position is kept and sent.
    const watchedNow = reachedWatched(position, length, watchedPointRef.current);
    if (watchedNow) sawWatched.current = true;
    lib.notePlay(id, position, length, watchedNow);
    if (!source) {
      const client = putioRef.current;
      if (client && id >= 0) void positionSync.save(client, id, position, length, watchedPointRef.current);
      return;
    }
    // Opening a watched video for a few seconds doesn't un-mark it, here or on the server.
    const peek = !watchedNow && position < STARTED_SECONDS && lib.isWatched(id);
    if (!peek) {
      if (watchedNow) lib.noteWatched(id, length); else lib.noteProgress(id, position, length);
    }
    reportSave(source.reporter, { position, watched: watchedNow, paused: Boolean(el?.paused), closing, peek });
  }, [id, lib, sourcePlay]);

  // Watched: the end was reached, or the next episode was played (by the button or the countdown).
  const finish = useCallback((el: HTMLVideoElement | null = video.current) => {
    if (epoch.current !== accountEpoch()) return;
    const length = el?.duration && Number.isFinite(el.duration) ? el.duration : undefined;
    if (el) lastSaved.current = Math.floor(el.currentTime);
    sawWatched.current = true;
    lib.notePlay(id, 0, length, true);
    const source = sourcePlay();
    if (source) {
      lib.noteWatched(id, length);
      source.reporter.watched();
    } else if (putioRef.current && id >= 0) {
      void positionSync.finish(putioRef.current, id, length);
    }
  }, [id, lib, sourcePlay]);

  /** The video has played (its first "playing"), so a pause and a play again are a resume. */
  const startedPlaying = useRef(false);

  // What this play teaches about where the show's credits start (once per play: Next Episode, or the close).
  const learn = useCallback((el: HTMLVideoElement | null, pressedNext: boolean) => {
    const match = entryRef.current?.match;
    const seen = playedNow(el, lastSeen.current);
    if (epoch.current !== accountEpoch() || !match || !seen.duration || seen.position <= 0) return;
    const sample = credits.learn({ position: seen.position, duration: seen.duration, chapters: marksRef.current, playStartedAt: playStartedAt.current, pressedNext });
    if (sample !== undefined) recordCreditsSample(match.tmdbID, sample, seen.duration);
  }, [credits]);

  useEffect(() => {
    // Held here: React has let go of the ref by the time this cleanup runs.
    const el = video.current;
    // The page going away and the close: saved, and a media server hears "stopped" (sent with keepalive).
    const onHide = () => save(true, el, true);
    window.addEventListener("pagehide", onHide);
    return () => { window.removeEventListener("pagehide", onHide); save(true, el, true); learn(el, false); };
  }, [save, learn]);

  // The close: whether this play reached watched decides what "How was it?" asks (after the save above, so it runs
  // after it). The decision is made a tick later, so a StrictMode remount cancels it.
  useEffect(() => {
    const el = video.current;
    return () => {
      const m = entryRef.current?.match;
      const key = m ? titleKey(m) : undefined;
      const { position, duration } = playedNow(el, lastSeen.current);
      const reached = reachedWatchedThisPlay({
        sawWatched: sawWatched.current, position, duration,
        creditsStart: watchedPointRef.current, startedAt: playStartedAt.current, watchedBefore: watchedBefore.current,
      });
      const name = m?.kind === "tv" ? queryClient.getQueryData<Episode[]>(["season", m.tmdbID, m.season])?.find((e) => e.number === m.episode)?.name : undefined;
      const finished = m && key && reached && (m.kind === "movie" || m.kind === "tv")
        ? { key, titleLine: titleLine(m.title, m.season, m.episode, name), profileID: activeIDRef.current, tmdbID: m.tmdbID, kind: m.kind, season: m.season, episode: m.episode }
        : undefined;
      playerClosed(id, { finished, show: m?.kind === "tv" ? m.tmdbID : undefined, nextStarting: nextStarting.current, openedAt: openedAt.current });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Playback stopped: the profile is saved at once (after the save above; the 30 s check waits a minute while playing).
  const { controller: profiles } = useProfiles();
  useEffect(() => () => { void profiles?.saveIfChanged(); }, [profiles, id]);

  // "Resumed at … · Start over" goes a few seconds after playback starts (or on a seek, or when pressed).
  useEffect(() => {
    if (!resumeNotice || !playing) return;
    const timer = window.setTimeout(() => setResumeNotice(false), RESUME_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [resumeNotice, playing]);

  // Subtitles: our <track> stays "hidden" (the overlay draws it), except in Picture in Picture where only the
  // browser can draw. Tracks from the stream itself stay off.
  const ownTrack = useRef<TextTrack | null>(null);
  const [textTrack, setTextTrack] = useState<TextTrack | null>(null);
  const trackRef = useCallback((el: HTMLTrackElement | null) => {
    ownTrack.current = el?.track ?? null;
    if (el) el.track.mode = pipRef.current ? "showing" : "hidden";
    setTextTrack(el?.track ?? null);
  }, []);
  useEffect(() => {
    if (textTrack) textTrack.mode = pip ? "showing" : "hidden";
  }, [textTrack, pip]);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const quiet = () => {
      for (const t of Array.from(el.textTracks)) if (t !== ownTrack.current && t.mode !== "disabled") t.mode = "disabled";
    };
    const enter = () => setPip(true);
    const leave = () => setPip(false);
    el.textTracks.addEventListener("addtrack", quiet);
    el.textTracks.addEventListener("change", quiet);
    el.addEventListener("enterpictureinpicture", enter);
    el.addEventListener("leavepictureinpicture", leave);
    return () => {
      el.textTracks.removeEventListener("addtrack", quiet);
      el.textTracks.removeEventListener("change", quiet);
      el.removeEventListener("enterpictureinpicture", enter);
      el.removeEventListener("leavepictureinpicture", leave);
    };
  }, []);

  // Where the subtitles, the resume notice and the Next Episode card sit: clear of the bottom controls while shown.
  const frame = useVideoFrame(stage, video);
  const [controlsHeight, setControlsHeight] = useState(96);
  useEffect(() => {
    const bar = bottomBar.current, box = stage.current;
    if (!bar || !box) return;
    const measure = () => setControlsHeight(Math.round(box.getBoundingClientRect().bottom - bar.getBoundingClientRect().top));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const lift = chrome ? controlsHeight + 12 : 0;

  // Controls fade after 3 s, playing or paused, unless something holds them (controlsFade.ts).
  const hideTimer = useRef<number>();
  const poke = useCallback(() => {
    setChrome(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { if (mayFade(holds.current)) setChrome(false); }, CONTROLS_FADE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);
  // When a hold ends the 3 s count starts again; while one is on, the controls show.
  useEffect(() => { if (mayFade(holds.current)) poke(); }, [menu, goToTime, scrubbing, ended, shownError, poke]);
  useEffect(() => { if (!mayFade(holds.current)) setChrome(true); }, [menu, goToTime, scrubbing, ended, shownError]);
  // Faded controls can't be focused.
  useLayoutEffect(() => {
    for (const bar of [topBar.current, bottomBar.current, centerBar.current]) bar?.toggleAttribute("inert", !chrome);
  }, [chrome]);

  const toggleMenu = useCallback((which: Menu) => {
    setMenu((open) => (open === which ? null : which));
    poke();
  }, [poke]);
  const closeMenu = useCallback(() => { setMenu(null); poke(); }, [poke]);

  // A click outside a menu closes it (and only that: the click doesn't also pause).
  const swallowClick = useRef(false);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(".menu-anchor")) return;
      swallowClick.current = e.target === video.current;
      setMenu(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menu]);

  const toggle = useCallback(() => {
    const el = video.current;
    if (!el) return;
    if (el.paused) void el.play(); else el.pause();
    poke();
  }, [poke]);
  /** The one clamp (lib/player/timeEntry.seekTarget). Returns where it landed, for what's shown. */
  const seekTo = useCallback((seconds: number, quiet = false): number | undefined => {
    const el = video.current;
    if (!el) return undefined;
    landed.current = true; // the viewer (or an intro skip) moved: the resume gate is open (native reportStartLanded)
    const target = seekTarget(seconds, el.duration);
    el.currentTime = target;
    setResumeNotice(false);
    if (!quiet) poke();
    return target;
  }, [poke]);
  const tickIntro = (el: HTMLVideoElement) => {
    intro.resolve(el.duration, marksRef.current);
    if (!landed.current && !startLanded(el.currentTime, resumeTarget.current)) return;
    landed.current = true;
    const action = intro.update(el.currentTime, settingsRef.current.skipIntros);
    if (action.type === "autoSkip") {
      seekTo(action.to, true); // an automatic skip doesn't bring the controls up
      window.clearTimeout(introNotice.current);
      introNotice.current = window.setTimeout(() => setIntroUI((s) => (s === "skipped" ? null : s)), SKIPPED_NOTICE_MS);
    } else if (action.type === "offer") window.clearTimeout(introNotice.current);
    setIntroUI((s) => nextIntroUI(s, action));
  };
  const skipIntro = useCallback(() => {
    const r = intro.range;
    if (!r) return;
    intro.skipped();
    seekTo(r.end);
    setIntroUI(null);
    poke();
  }, [intro, seekTo, poke]);
  const skip = useCallback((seconds: number) => {
    if (video.current) seekTo(video.current.currentTime + seconds);
  }, [seekTo]);
  const chooseSpeed = useCallback((value: number) => {
    const el = video.current;
    if (!el) return;
    el.defaultPlaybackRate = value;
    el.playbackRate = value;
    setRate(value);
  }, []);
  const chooseAudio = useCallback((index: number) => {
    const el = video.current;
    if (hlsRef.current) {
      hlsRef.current.audioTrack = index;
    } else if (el) {
      const tracks = nativeAudio(el);
      if (tracks) for (let i = 0; i < tracks.length; i++) tracks[i].enabled = i === index;
    }
    setAudio((a) => ({ ...a, index }));
  }, []);
  const fullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen();
  }, []);
  const close = useCallback(() => {
    save(true, video.current, true);
    if (window.history.length > 1) navigate(-1); else navigate(item ? titlePath(item) : "/");
  }, [navigate, item, save]);
  const playNext = useCallback(() => {
    if (!next) return;
    learn(video.current, true);
    finish();
    finished.current = true;
    nextStarting.current = true;
    navigate(playPath(next.id), { replace: true });
  }, [next, learn, finish, navigate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (goToTimeRef.current) return;
      if (e.key === "Tab" && !chromeRef.current) flushSync(() => setChrome(true));
      if (e.target instanceof HTMLInputElement && e.target.type !== "range") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (menuRef.current) {
        if (e.key === "Escape") { e.preventDefault(); closeMenu(); }
        // Inside a menu, keys work its buttons and pickers.
        if (e.target instanceof Element && e.target.closest(".menu")) return;
      }
      switch (e.key) {
        case " ": case "k": e.preventDefault(); toggle(); break;
        case "ArrowLeft": e.preventDefault(); skip(-10); break;
        case "ArrowRight": e.preventDefault(); skip(10); break;
        case "f": fullscreen(); break;
        case "g": e.preventDefault(); setGoToTime(true); break;
        case "s": if (introUIRef.current === "offer") { e.preventDefault(); skipIntro(); } break;
        case "m": if (video.current) video.current.muted = !video.current.muted; break;
        case "<": chooseSpeed(SPEEDS[Math.max(0, SPEEDS.indexOf(rate) - 1)] ?? 1); break;
        case ">": chooseSpeed(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(rate) + 1)] ?? 1); break;
        case "Escape": if (!document.fullscreenElement && !menuRef.current) close(); break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, skip, fullscreen, close, closeMenu, chooseSpeed, rate, skipIntro]);

  // Next Episode: shows when the credits start, counts down and plays (Settings → auto-play), hides on a seek back.
  const remaining = duration ? duration - time : 0;
  const cardState = next ? nextUpCardState(time, duration, ended, creditsDismissed, start?.seconds, holding) : "hidden";
  useEffect(() => {
    if (creditsDismissed && start && time < start.seconds) setCreditsDismissed(false);
  }, [creditsDismissed, start, time]);

  return (
    <div className={chrome ? "player" : "player player-quiet"} ref={stage}
      onPointerMove={(e) => { if (e.pointerType === "mouse") poke(); }}
      onPointerDown={(e) => { lastPointer.current = e.pointerType; if (e.pointerType === "mouse") holds.current.focusInside = false; }}
      onKeyDown={(e) => { if (!e.ctrlKey && !e.metaKey) poke(); }}
      onFocus={(e) => { if (inControls(e.target) && isKeyboardFocus(e.target as Element)) { holds.current.focusInside = true; poke(); } }}
      onBlur={(e) => { holds.current.focusInside = focusHoldAfterBlur(holds.current.focusInside, inControls(e.relatedTarget)); poke(); }}
      onClick={(e) => {
        if (e.target instanceof Element && e.target.closest(".dialog-backdrop")) return;
        const swallow = swallowClick.current;
        swallowClick.current = false;
        if (swallow || e.target !== video.current) return;
        const tap = pictureTap(lastPointer.current, chrome);
        if (tap === "togglePlay") { toggle(); poke(); }
        else if (tap === "show") poke();
        else { window.clearTimeout(hideTimer.current); if (mayFade(holds.current)) setChrome(false); }
      }}>
      <video
        ref={video}
        className="player-video"
        playsInline
        onPlay={(e) => {
          setPlaying(true); setEnded(false); poke();
          // Playing again after a pause: a media server hears it isn't paused any more (native's resumed).
          if (startedPlaying.current && sourcePlay() && e.currentTarget.currentTime > 0) save(true, e.currentTarget);
        }}
        onPlaying={(e) => { startedPlaying.current = true; sourcePlay()?.reporter.playing(e.currentTarget.currentTime); }}
        onPause={() => { setPlaying(false); poke(); save(true); }}
        onTimeUpdate={(e) => { noteSeen(e.currentTarget); setTime(e.currentTarget.currentTime); save(); tickIntro(e.currentTarget); }}
        onDurationChange={(e) => { noteSeen(e.currentTarget); setDuration(e.currentTarget.duration); }}
        onProgress={(e) => { const b = e.currentTarget.buffered; if (b.length) setBuffered(b.end(b.length - 1)); }}
        onRateChange={(e) => setRate(e.currentTarget.playbackRate)}
        onSeeking={(e) => { if (e.currentTarget.duration - e.currentTarget.currentTime > 1.5) setEnded(false); }}
        onEnded={(e) => { setEnded(true); setChrome(true); finish(e.currentTarget); }}
      >
        {subs.trackURL && <track key={subs.trackURL} ref={trackRef} kind="subtitles" src={subs.trackURL} label="Subtitles" />}
      </video>

      {!shownError && <SubtitleOverlay track={textTrack} style={settings.subtitleStyle} frame={frame} lift={lift} />}

      <div className="player-top" ref={topBar} {...holdPointer}>
        <div className="player-title">
          <button type="button" className="icon-button icon-button-large" aria-label="Close (Esc)" onClick={close}><CloseIcon /></button>
          <div>
            <div className="strong">{title}</div>
            {subtitle && <div className="muted small">{subtitle}</div>}
          </div>
        </div>
        <div className="player-tools">
          {item && <Link to={titlePath(item)} className="pill pill-small"><InfoIcon size={16} />{item.kind === "tv" ? "Show details" : "Movie details"}</Link>}
          {audio.labels.length > 1 && (
            <div className="menu-anchor">
              <button type="button" className="icon-button" aria-label="Audio" aria-haspopup="menu" aria-expanded={menu === "audio"} onClick={() => toggleMenu("audio")}><AudioIcon /></button>
              {menu === "audio" && (
                <ChoiceMenu label="Audio" value={audio.index} options={audio.labels.map((label, i) => ({ value: i, label }))}
                  onChoose={(i) => { chooseAudio(i); closeMenu(); }} />
              )}
            </div>
          )}
          <div className="menu-anchor">
            <button type="button" className="icon-button speed-button tabular" aria-label={`Playback speed, ${speedText(rate)}`} aria-haspopup="menu" aria-expanded={menu === "speed"}
              onClick={() => toggleMenu("speed")}>{speedText(rate)}</button>
            {menu === "speed" && (
              <ChoiceMenu label="Speed" value={rate} options={SPEEDS.map((value) => ({ value, label: value === 1 ? "1× (normal)" : speedText(value) }))}
                onChoose={(value) => { chooseSpeed(value); closeMenu(); }} />
            )}
          </div>
          <div className="menu-anchor">
            <button type="button" className="icon-button" data-on={subs.showing} aria-label={subs.showing ? "Subtitles (on)" : "Subtitles"} aria-haspopup="dialog" aria-expanded={menu === "subtitles"}
              onClick={() => toggleMenu("subtitles")}><SubtitlesIcon /></button>
            {menu === "subtitles" && <SubtitleMenu subtitles={subs} style={settings.subtitleStyle} onPicked={closeMenu} />}
          </div>
          {document.pictureInPictureEnabled && (
            <button type="button" className="icon-button" aria-label="Picture in picture" onClick={() => { void video.current?.requestPictureInPicture(); }}><PipIcon /></button>
          )}
          <button type="button" className="icon-button" aria-label="Full screen (F)" onClick={fullscreen}><FullscreenIcon /></button>
        </div>
      </div>

      {shownError ? (
        <div className="player-center player-error" ref={centerBar} {...holdPointer}>
          <p>{shownError}</p>
          {needsAccess && !error && !waiting && <button type="button" className="pill" onClick={allowAccess}>{FOLDER_ACCESS_TEXT.button}</button>}
          <button type="button" className="pill" onClick={close}>Close</button>
        </div>
      ) : (
        <div className="player-center" ref={centerBar} {...holdPointer}>
          <button type="button" className="round-button round-large" aria-label="Back 10 seconds (Left arrow)" onClick={() => skip(-10)}><Back10 size={26} /></button>
          <button type="button" className="round-button round-huge" aria-label={playing ? "Pause (Space)" : "Play (Space)"} onClick={toggle}>
            {playing ? <PauseIcon size={34} /> : <PlayIcon size={34} />}
          </button>
          <button type="button" className="round-button round-large" aria-label="Forward 10 seconds (Right arrow)" onClick={() => skip(10)}><Forward10 size={26} /></button>
        </div>
      )}

      {resumeNotice && resumedFrom > 0 && (
        <button type="button" className="pill pill-small resume-notice" style={{ bottom: chrome ? lift : 24 }}
          onClick={() => { seekTo(0); setResumeNotice(false); }}>
          Resumed at {clock(resumedFrom)}{resumedFromCopy ? " from another version" : ""} · Start over
        </button>
      )}

      {next && cardState !== "hidden" && (
        <NextUpCard next={next} state={cardState} autoplay={settings.autoPlayNextEpisode} playing={playing} lift={lift}
          onPlay={playNext} onWatchCredits={() => { setCreditsDismissed(true); credits.watchCreditsChosen(); }} />
      )}

      {introUI && !shownError && <SkipIntro state={introUI} bottom={chrome ? lift + 16 : 24} onSkip={skipIntro} />}

      <div className="player-bottom" ref={bottomBar} {...holdPointer}>
        <div className="scrubber">
          <div className="scrubber-track" />
          <div className="scrubber-buffered" style={{ width: `${duration ? (buffered / duration) * 100 : 0}%` }} />
          <div className="scrubber-played" style={{ width: `${duration ? (time / duration) * 100 : 0}%` }} />
          <input type="range" aria-label="Position" min={0} max={duration || 0} step={1} value={time}
            onPointerDown={() => setScrubbing(true)} onPointerUp={() => setScrubbing(false)} onPointerCancel={() => setScrubbing(false)} onBlur={() => setScrubbing(false)}
            onChange={(e) => { seekTo(Number(e.target.value)); setTime(Number(e.target.value)); }} />
        </div>
        <div className="player-times">
          <button type="button" className="player-time-button tabular" aria-label="Go to Time (G)" onClick={() => setGoToTime(true)}>{clock(time)}</button>
          <span className="shortcuts">Space play / pause · ← → 10 seconds · &lt; &gt; speed · G go to time · F full screen · Esc close{introUI === "offer" ? " · S skip intro" : ""}</span>
          <span className="tabular">−{clock(remaining)}</span>
        </div>
      </div>

      {goToTime && <GoToTime onGo={(s) => { const at = seekTo(s); if (at !== undefined) setTime(at); setGoToTime(false); poke(); }} onClose={() => { setGoToTime(false); poke(); }} />}
    </div>
  );
}
