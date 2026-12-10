import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { PutioError } from "./api/putio";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { PinGate } from "./components/profiles/PinGate";
import { RatingHost } from "./components/RatingHost";
import { playerMayOpen } from "./lib/profiles/playerGate";
import { ComingUp } from "./pages/ComingUp";
import { Home } from "./pages/Home";
import { Library } from "./pages/Library";
import { ListPage } from "./pages/ListPage";
import { Person } from "./pages/Person";
import { Search } from "./pages/Search";
import { Title } from "./pages/Title";
import { useIMDbSync } from "./lib/imdbSync";
import { library } from "./lib/library";
import { mediaServers } from "./lib/mediaServers/store";
import { isOnboarded, markOnboarded, migrateOnboarded, needsWelcome, pathAfterWelcome, welcomeForced } from "./lib/onboarding";
import { dismissRevoked, isDismissed, isRevoked, showRevokedPage } from "./lib/putioGate";
import { keys, readString } from "./lib/storage";
import { MyListProvider, ToastProvider, useAccount, useOldFolderMerge, usePositionChecks } from "./state/hooks";
import { ProfilesProvider, useProfiles } from "./state/profiles";
import { SessionProvider, useSession } from "./state/session";
import { TransfersProvider } from "./state/transfers";

// The player brings hls.js: loaded only when something plays.
const Player = lazy(() => import("./pages/Player").then((m) => ({ default: m.Player })));
// put.io's revoked-sign-in page: rare, so loaded when it shows.
const SignIn = lazy(() => import("./pages/SignIn").then((m) => ({ default: m.SignIn })));
// Settings (and the profile pages it opens) load when opened, so the first page load stays small.
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
// Who's watching? (and its editor) load when they show.
const WhoIsWatching = lazy(() => import("./components/profiles/WhoIsWatching").then((m) => ({ default: m.WhoIsWatching })));
const Browse = lazy(() => import("./pages/Browse").then((m) => ({ default: m.Browse })));
const Surprise = lazy(() => import("./pages/Surprise").then((m) => ({ default: m.Surprise })));
const MDBListsPage = lazy(() => import("./pages/MDBListPages").then((m) => ({ default: m.MDBListsPage })));
const MDBChartPage = lazy(() => import("./pages/MDBListPages").then((m) => ({ default: m.MDBChartPage })));
const MDBListPage = lazy(() => import("./pages/MDBListPages").then((m) => ({ default: m.MDBListPage })));
const Profiles = lazy(() => import("./pages/Profiles").then((m) => ({ default: m.Profiles })));
// Files and Trash (never in a Kids profile) load when opened.
const Files = lazy(() => import("./pages/Files").then((m) => ({ default: m.Files })));
const Trash = lazy(() => import("./pages/Trash").then((m) => ({ default: m.Trash })));
// The welcome flow (and its poster wall): a new browser's first page only.
const Welcome = lazy(() => import("./pages/Welcome").then((m) => ({ default: m.Welcome })));

// Before the first render: a browser already in use (a put.io token, a media server, a library, saved settings, or
// put.io's sign-out still to tell) is marked as past the welcome flow, so existing users never see it. Settings only
// by whether they're saved (not parsed: this runs at every start).
migrateOnboarded({
  putioToken: readString(keys.putioToken) !== null, servers: mediaServers.hasAny(), library: library.entries.length > 0,
  settings: readString(keys.settings) !== null, revoked: isRevoked(),
});

/** put.io's pages (Files, Trash): without put.io, Settings → Media Servers instead. */
function PutioOnly({ children }: { children: ReactNode }) {
  const { putio } = useSession();
  return putio ? <Suspense fallback={<div className="page" />}>{children}</Suspense> : <Navigate to="/settings?page=media-servers" replace />;
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function Routed() {
  const { putio, signOut } = useSession();
  const { controller, needsPicker } = useProfiles();
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const [dismissed, setDismissed] = useState(isDismissed);
  const [welcome, setWelcome] = useState(() => needsWelcome({
    onboarded: isOnboarded(), putioToken: Boolean(putio), servers: mediaServers.hasAny(), library: library.entries.length > 0,
    settings: readString(keys.settings) !== null, revoked: isRevoked(), forced: welcomeForced(),
  }));
  // The page the browser opened on (a shared link): the flow ends there.
  const [returnTo] = useState(() => pathAfterWelcome(location.pathname, location.search, location.hash));
  useOldFolderMerge();
  usePositionChecks({ onFocus: true });
  useIMDbSync();
  // What the parent PIN opened (Settings, /profiles) closes again once the app is elsewhere.
  const behindPin = location.pathname === "/settings" || location.pathname === "/profiles";
  useEffect(() => {
    if (!behindPin) controller?.relockKids();
  }, [behindPin, controller]);
  // put.io no longer accepts the sign-in (revoked or expired): signed out (a Kids profile too), and told so.
  useEffect(() => {
    if (account.error instanceof PutioError && account.error.status === 401) signOut({ revoked: true });
  }, [account.error, signOut]);
  // A new browser starts with the welcome flow; either of its last buttons sets the flag and opens the page it was
  // opened on (Home, or a shared link).
  if (welcome) {
    const done = () => { markOnboarded(); setWelcome(false); navigate(returnTo, { replace: true }); };
    return <Suspense fallback={<div className="welcome" />}><Welcome onDone={done} /></Suspense>;
  }
  // Without put.io the app is for whoever uses this browser (media servers); only a revoked sign-in asks first.
  if (showRevokedPage({ putio: Boolean(putio), revoked: isRevoked(), dismissed })) {
    return <Suspense fallback={<main className="signin" />}><SignIn onContinue={() => { dismissRevoked(); setDismissed(true); }} /></Suspense>;
  }
  // Who's watching? takes the app's place until a profile is picked in this browser; then the page asked for shows
  // (not /profiles again).
  if (needsPicker) {
    const done = () => {
      if (location.pathname === "/profiles") navigate("/", { replace: true });
      // Anywhere else (Settings behind the PIN included), what a PIN opened before the pick closes again.
      else controller?.relockKids();
    };
    return <Suspense fallback={<div className="page" />}><WhoIsWatching onDone={done} /></Suspense>;
  }
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/movies" element={<Suspense fallback={<div className="page" />}><Browse key="movie" kind="movie" /></Suspense>} />
      <Route path="/tv" element={<Suspense fallback={<div className="page" />}><Browse key="tv" kind="tv" /></Suspense>} />
      <Route path="/coming-up" element={<ComingUp />} />
      <Route path="/search" element={<Search />} />
      <Route path="/library" element={<Library />} />
      <Route path="/files" element={<PutioOnly><Files /></PutioOnly>} />
      <Route path="/files/:folderID" element={<PutioOnly><Files /></PutioOnly>} />
      <Route path="/title/:kind/:id" element={<Title />} />
      <Route path="/play/:fileID" element={<PlayerGate><Suspense fallback={<div className="player" />}><Player /></Suspense></PlayerGate>} />
      {/* Inside a Kids profile both are behind the parent PIN. */}
      <Route path="/profiles" element={<PinGate><Suspense fallback={<div className="page" />}><Profiles /></Suspense></PinGate>} />
      <Route path="/settings" element={<PinGate><Suspense fallback={<div className="page" />}><Settings /></Suspense></PinGate>} />
      <Route path="/person/:id" element={<Person />} />
      <Route path="/surprise" element={<Suspense fallback={<div className="page" />}><Surprise key="surprise" mode="surprise" /></Suspense>} />
      <Route path="/blast" element={<Suspense fallback={<div className="page" />}><Surprise key="blast" mode="blast" /></Suspense>} />
      <Route path="/trash" element={<PutioOnly><Trash /></PutioOnly>} />
      <Route path="/mdblist/:kind" element={<Suspense fallback={<div className="page" />}><MDBListsPage /></Suspense>} />
      <Route path="/mdblist/chart/:kind/:chart" element={<Suspense fallback={<div className="page" />}><MDBChartPage /></Suspense>} />
      <Route path="/mdblist/list/:id" element={<Suspense fallback={<div className="page" />}><MDBListPage /></Suspense>} />
      <Route path="/list/:source/:id" element={<ListPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** A page load straight into /play/:id waits until it's known whether Who's watching? asks first: the controller
 * never asks while a video plays, so a player opened early would play for whoever is picked next. */
function PlayerGate({ children }: { children: ReactNode }) {
  const { ready, needsPicker, snapshot } = useProfiles();
  return playerMayOpen({ ready, needsPicker, profiles: snapshot.all.length }) ? <>{children}</> : <div className="player" />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <ProfilesProvider>
          <MyListProvider>
            <ToastProvider>
              <TransfersProvider>
                <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                  <Routed />
                  <RatingHost />
                </BrowserRouter>
              </TransfersProvider>
            </ToastProvider>
          </MyListProvider>
        </ProfilesProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
