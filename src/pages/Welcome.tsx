/** The welcome flow (a port of native's WelcomeFlow, spec 2.12): a new browser's first page. The poster wall with the
 * name, one line and Get started; then "Where are your movies?" with a card for each kind of library, each opening
 * the same sign-in as Settings → Media Servers. Any number can be added, or none (just browse). Loaded only when it
 * shows. */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { hasTMDB } from "../api/tmdb";
import { ChevronLeft, Mark, Wordmark } from "../components/Icons";
import { addFolder } from "../components/mediaServers/addFolder";
import { PutioSignInDialog } from "../components/mediaServers/PutioSignInDialog";
import { MISSING_TMDB_TEXT } from "../components/mediaServers/text";
import { PosterWall } from "../components/PosterWall";
import { folderAccessSupported } from "../lib/mediaServers/folders/access";
import { addedAnnouncement, CHOICE_TEXT, choicesInput, libraryChoices, WELCOME_TEXT as T, type LibraryChoice, type LibraryKind } from "../lib/mediaServers/libraryChoices";
import { useMediaServers } from "../lib/mediaServers/store";
import { useAccount, useToast } from "../state/hooks";
import { useSession } from "../state/session";
import "../styles/welcome.css";

const AddJellyfin = lazy(() => import("../components/mediaServers/AddJellyfin").then((m) => ({ default: m.AddJellyfin })));
const AddPlex = lazy(() => import("../components/mediaServers/AddPlex").then((m) => ({ default: m.AddPlex })));
const AddWebDAV = lazy(() => import("../components/mediaServers/AddWebDAV").then((m) => ({ default: m.AddWebDAV })));

type Opened = "putio" | "plex" | "jellyfin" | "webdav";

/** `onDone`: the flow ended (either bottom button); the app takes over. */
export function Welcome({ onDone }: { onDone: () => void }) {
  const [page, setPage] = useState<1 | 2>(1);
  // Back from the cards: focus goes to Get started (the button that left page 1), not lost with the Back button.
  const [cameBack, setCameBack] = useState(false);
  return (
    <main className="welcome">
      {page === 1
        ? <WelcomeScreen next={() => setPage(2)} focusStart={cameBack} />
        : <LibraryPicker back={() => { setCameBack(true); setPage(1); }} finish={onDone} />}
    </main>
  );
}

/** Moves focus to the page's heading when it shows, so a screen reader starts there. */
function useFocusOnShow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return ref;
}

function WelcomeScreen({ next, focusStart }: { next: () => void; focusStart: boolean }) {
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (focusStart) start.current?.focus(); }, [focusStart]);
  return (
    <section className="welcome-screen">
      <PosterWall />
      <div className="welcome-intro">
        <Mark size={108} />
        <h1 className="welcome-wordmark"><Wordmark /></h1>
        <p className="welcome-tagline">{T.tagline}</p>
        {!hasTMDB && <p className="error-text small">{MISSING_TMDB_TEXT}</p>}
        <button ref={start} type="button" className="pill pill-primary welcome-primary" onClick={next}>{T.getStarted}</button>
      </div>
    </section>
  );
}

function LibraryPicker({ back, finish }: { back: () => void; finish: () => void }) {
  const list = useMediaServers();
  const { putio } = useSession();
  const account = useAccount().data;
  const toast = useToast();
  const [opened, setOpened] = useState<Opened>();
  const heading = useFocusOnShow<HTMLHeadingElement>();
  const choices = libraryChoices(choicesInput(list, { signedIn: Boolean(putio), name: account?.username }, folderAccessSupported()));
  const anyAdded = choices.some((c) => c.isAdded);
  const announcement = useAddedAnnouncement(choices);
  const close = () => setOpened(undefined);

  /** The picker opens from this click (the browser needs it): addFolder is in this chunk, so nothing waits first. */
  function onAddFolder() {
    addFolder().then((out) => { if (out && "message" in out) toast(out.message); }).catch(() => {});
  }

  function open(kind: LibraryKind) {
    if (kind === "folder") onAddFolder();
    else setOpened(kind);
  }

  return (
    <section className="welcome-libraries">
      <div className="welcome-libraries-inner">
        <button type="button" className="welcome-back" onClick={back}><ChevronLeft size={18} />{T.back}</button>
        <div className="welcome-heading">
          <h1 ref={heading} tabIndex={-1}>{T.title}</h1>
          <p className="muted">{T.subtitle}</p>
        </div>
        <div className="welcome-cards">
          {choices.map((choice) => (
            // One account each: an added put.io or Plex is already there (signing out is in Settings).
            (choice.kind === "putio" || choice.kind === "plex") && choice.isAdded
              ? <div key={choice.kind} className="welcome-card welcome-card-added"><CardContent choice={choice} /></div>
              : (
                <button key={choice.kind} type="button" className={`welcome-card${choice.isAdded ? " welcome-card-added" : ""}`} onClick={() => open(choice.kind)}>
                  <CardContent choice={choice} />
                </button>
              )
          ))}
        </div>
        <button type="button" className="pill pill-primary welcome-primary" onClick={finish}>{anyAdded ? T.startWatching : T.justBrowse}</button>
        <p className="visually-hidden" aria-live="polite">{announcement}</p>
      </div>

      {opened === "putio" && <PutioSignInDialog onClose={close} />}
      <Suspense fallback={null}>
        {opened === "jellyfin" && <AddJellyfin onClose={close} />}
        {opened === "plex" && <AddPlex onClose={close} />}
        {opened === "webdav" && <AddWebDAV onClose={close} />}
      </Suspense>
    </section>
  );
}

/** The card just added, said once ("Jellyfin, Home"): what the cards were when the page showed isn't news. */
function useAddedAnnouncement(choices: LibraryChoice[]): string {
  const previous = useRef(choices);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const news = addedAnnouncement(previous.current, choices);
    previous.current = choices;
    if (news) setSaid(news);
  }, [choices]);
  return said;
}

/** A card: a generic symbol (never a company's logo), the name, and what it is, or who or how many once added. */
function CardContent({ choice }: { choice: LibraryChoice }) {
  const text = CHOICE_TEXT[choice.kind];
  return (
    <>
      <span className="welcome-card-top">
        <span className={`welcome-card-icon welcome-icon-${choice.kind}`} aria-hidden="true">{ICONS[choice.kind]}</span>
        <span className={choice.isAdded ? "welcome-card-mark welcome-card-check" : "welcome-card-mark"} aria-hidden="true">
          {choice.isAdded ? MARKS.check : MARKS.plus}
        </span>
      </span>
      <span className="welcome-card-text">
        <span className="welcome-card-title">{text.title}</span>
        <span className={choice.isAdded ? "welcome-card-detail" : "welcome-card-line"}>{choice.detail ?? text.line}</span>
      </span>
    </>
  );
}

const svg = (children: ReactNode, size = 26) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);

/** Cloud, play in a square, server, hard drive, folder. */
const ICONS: Record<LibraryKind, ReactNode> = {
  putio: svg(<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.47 1.7A3.75 3.75 0 0 1 17.25 18.5z" />),
  plex: svg(<><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M10 8.5v7l5.5-3.5z" /></>),
  jellyfin: svg(<path d="M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01" />),
  webdav: svg(<path d="M3 14l2.5-8h13L21 14v5H3zM3 14h18M17 16.5h.01" />),
  folder: svg(<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />),
};

const MARKS = {
  plus: svg(<><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>, 24),
  check: svg(<><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.8" /></>, 24),
};
