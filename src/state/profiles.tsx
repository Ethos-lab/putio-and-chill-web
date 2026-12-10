import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { setRatingSaver } from "../lib/ratings";
import { watchOtherTabs } from "../lib/otherTabs";
import { readApplied } from "../lib/profiles/appliedRecord";
import type { ProfileController, ProfilesView } from "../lib/profiles/controller";
import { waitingView } from "../lib/profiles/waitingView";
import type { Profile } from "../lib/profiles/profileFile";
import type { ProfilesSnapshot } from "../lib/profiles/profiles";
import { setLeaveAccount } from "../lib/signOut";
import { useSession } from "./session";

interface ProfilesContextValue {
  controller?: ProfileController;
  /** Until the controller is there (signed out, or its code still loading). */
  waiting: ProfilesView;
}

const ProfilesContext = createContext<ProfilesContextValue>({ waiting: waitingView({ putio: undefined, failedFor: undefined, appliedKids: false }) });
const noSubscription = () => () => {};

/** The profile controller for the signed-in put.io (its code loaded on demand): started at once; a save check every
 * 30 s; a save when the tab is hidden or closed; a read of put.io when it comes back (at most once a minute). Signing
 * out runs its `leave` first (lib/signOut.ts). Another tab changing the profile or the sign-in reloads this one
 * (lib/otherTabs.ts). */
export function ProfilesProvider({ children }: { children: ReactNode }) {
  const { putio } = useSession();
  const [controller, setController] = useState<ProfileController>();
  // The put.io the profile code couldn't load for: the app goes on as one person (a later sign-in tries again).
  const [failedFor, setFailedFor] = useState<unknown>();
  // While the profile code loads, a Kids profile applied last fails closed (age 0), and the player waits
  // (`playerMayOpen`).
  const waiting = useMemo(() => waitingView({ putio, failedFor, appliedKids: Boolean(putio && readApplied()?.isKids) }), [putio, failedFor]);
  const live = useRef<ProfileController>();

  // Another tab applied another profile, or signed out or in: what this tab holds in memory is someone else's. It
  // writes nothing more, its controller stops (no capture or save), and it loads again as the browser is now.
  useEffect(() => watchOtherTabs({ stop: () => live.current?.dispose() }), []);

  useEffect(() => {
    if (!putio) return;
    let cancelled = false;
    let made: ProfileController | undefined;
    const stops: (() => void)[] = [];
    void import("../lib/profiles/browserController").then(({ browserController, SAVE_EVERY_MS }) => {
      if (cancelled) return;
      const c = browserController(putio);
      made = c;
      live.current = c;
      setController(c);
      void c.start();
      stops.push(setLeaveAccount((force) => c.leave({ force })));
      stops.push(setRatingSaver(() => { void c.saveIfChanged(); }));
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
      if (!cancelled) setFailedFor(putio);
    });
    return () => {
      cancelled = true;
      for (const stop of stops) stop();
      if (made) {
        if (live.current === made) live.current = undefined;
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
