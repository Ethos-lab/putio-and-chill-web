import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { readApplied } from "../lib/profiles/appliedRecord";
import type { ProfileController, ProfilesView } from "../lib/profiles/controller";
import type { Profile } from "../lib/profiles/profileFile";
import type { ProfilesSnapshot } from "../lib/profiles/profiles";
import { setLeaveAccount } from "../lib/signOut";
import { useSession } from "./session";

interface ProfilesContextValue {
  controller?: ProfileController;
  /** Until the controller is there (signed out, or its code still loading). */
  waiting: ProfilesView;
}

const noProfiles: ProfilesSnapshot = { all: [], unreadable: new Set(), photos: new Map(), version: 0 };
const signedOut: ProfilesView = { profiles: noProfiles, needsPicker: false, unclaimed: false, ready: true };
const ProfilesContext = createContext<ProfilesContextValue>({ waiting: signedOut });
const noSubscription = () => () => {};

/** The profile controller for the signed-in put.io (its code loaded on demand): started at once; a save check every
 * 30 s; a save when the tab is hidden or closed; a read of put.io when it comes back (at most once a minute). Signing
 * out runs its `leave` first (lib/signOut.ts). */
export function ProfilesProvider({ children }: { children: ReactNode }) {
  const { putio } = useSession();
  const [controller, setController] = useState<ProfileController>();
  // The profile code couldn't load: the app goes on as one person.
  const [failed, setFailed] = useState(false);
  // While the profile code loads, a Kids profile applied last fails closed (age 0), and the player waits
  // (`playerMayOpen`).
  const waiting = useMemo<ProfilesView>(() => {
    if (!putio) return signedOut;
    const view: ProfilesView = { ...signedOut, ready: failed };
    if (readApplied()?.isKids) view.kidsAge = 0;
    return view;
  }, [putio, failed]);

  useEffect(() => {
    if (!putio) return;
    let cancelled = false;
    let made: ProfileController | undefined;
    const stops: (() => void)[] = [];
    void import("../lib/profiles/browserController").then(({ browserController, SAVE_EVERY_MS }) => {
      if (cancelled) return;
      const c = browserController(putio);
      made = c;
      setController(c);
      void c.start();
      stops.push(setLeaveAccount(() => c.leave()));
      const timer = setInterval(() => { void c.saveIfChanged({ throttled: true }); }, SAVE_EVERY_MS);
      stops.push(() => clearInterval(timer));
      const onVisibility = () => {
        if (document.visibilityState === "hidden") void c.saveIfChanged();
        else void c.refresh();
      };
      const onHide = () => { void c.saveIfChanged(); };
      const onFocus = () => { void c.refresh(); };
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", onHide);
      window.addEventListener("focus", onFocus);
      stops.push(() => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", onHide);
        window.removeEventListener("focus", onFocus);
      });
    }).catch((error: unknown) => {
      console.warn("Profiles couldn't load.", error);
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      for (const stop of stops) stop();
      if (made) {
        made.dispose();
        const gone = made;
        setController((current) => (current === gone ? undefined : current));
      }
    };
  }, [putio]);

  const value = useMemo<ProfilesContextValue>(() => ({ controller: putio ? controller : undefined, waiting }), [putio, controller, waiting]);
  return <ProfilesContext.Provider value={value}>{children}</ProfilesContext.Provider>;
}

/** The profiles, the one in use, whether Who's watching? should show instead of the app, whether that's known yet
 * (`ready`), whether this browser's history waits for the first pick, and the Kids age (undefined: not a Kids
 * profile). Signed out: no profiles. */
export function useProfiles(): {
  controller?: ProfileController; snapshot: ProfilesSnapshot; active?: Profile; needsPicker: boolean; ready: boolean; unclaimed: boolean; kidsAge?: number;
} {
  const { controller, waiting } = useContext(ProfilesContext);
  const waitingView = useMemo(() => () => waiting, [waiting]);
  const view = useSyncExternalStore(controller?.subscribe ?? noSubscription, controller?.view ?? waitingView);
  return {
    controller, snapshot: view.profiles, active: view.active, needsPicker: view.needsPicker, ready: view.ready, unclaimed: view.unclaimed, kidsAge: view.kidsAge,
  };
}
