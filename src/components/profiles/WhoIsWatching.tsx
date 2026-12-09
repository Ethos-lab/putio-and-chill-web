/** "Who's watching?" (native `ProfilePicker`): the profiles as round avatars with names, Add Profile, and Manage
 * Profiles (each avatar becomes an edit button with a pencil). Picking one switches to it. Reads put.io again when it
 * opens. Shown instead of the app until a profile is picked in this browser, and at /profiles. Inside a Kids profile
 * (and not opened behind the PIN): leaving it, Manage Profiles and Add Profile ask for the PIN first. */
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { focusLost } from "../../lib/focusLost";
import { pickOutcome } from "../../lib/profiles/editorSave";
import type { Profile } from "../../lib/profiles/profileFile";
import { useProfiles } from "../../state/profiles";
import { CloseIcon, PencilIcon, PlusIcon } from "../Icons";
import { Avatar } from "./Avatar";
import { PinPad } from "./PinPad";

// The editor (and the photo crop) load when it opens.
const ProfileEditor = lazy(() => import("./ProfileEditor").then((m) => ({ default: m.ProfileEditor })));

const AVATAR = 120;

/** What waits for the PIN inside a Kids profile. */
type PinAction = { kind: "pick"; id: string } | { kind: "manage" } | { kind: "add" };

/** `onDone`: a profile was picked (the switch is done). `onClose`: left without picking; none when the app needs a
 * pick first. `managing`: opens in Manage Profiles. */
export function WhoIsWatching({ onDone, onClose, managing: startManaging = false }: { onDone?: () => void; onClose?: () => void; managing?: boolean }) {
  const { controller, snapshot, active, needsPicker, kidsAge } = useProfiles();
  const [managing, setManaging] = useState(startManaging);
  const [editing, setEditing] = useState<{ profile?: Profile }>();
  /** The profile being switched to: its tile shows progress and nothing else takes a click meanwhile. */
  const [switchingTo, setSwitchingTo] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [askingPin, setAskingPin] = useState<PinAction>();
  const busy = switchingTo !== undefined || !controller;
  const heading = useRef<HTMLHeadingElement>(null);

  // Taking the app's place (or opened), focus starts at the title; and goes back there when the editor closes and
  // what opened it is gone (a deleted profile's tile).
  useEffect(() => {
    if (!editing && focusLost(document.activeElement, document.body)) heading.current?.focus();
  }, [editing]);

  // Profiles added, renamed or deleted on other devices since put.io was last read.
  useEffect(() => {
    void controller?.refresh({ force: true });
  }, [controller]);

  async function pick(id: string) {
    if (!controller || switchingTo !== undefined) return;
    setProblem(undefined);
    // Already the one in use (and picked): nothing to switch.
    if (id === active?.id && !needsPicker) {
      onDone?.();
      return;
    }
    setSwitchingTo(id);
    try {
      const outcome = pickOutcome(await controller.pick(id));
      if (outcome.kind === "done") onDone?.();
      // Refused inside a Kids profile (locked again meanwhile): the PIN first, then the pick again.
      else if (outcome.kind === "askPin") setAskingPin({ kind: "pick", id });
      else setProblem(outcome.problem);
    } finally {
      setSwitchingTo(undefined);
    }
  }

  function tap(profile: Profile) {
    if (busy) return;
    if (managing) setEditing({ profile });
    // Staying in the Kids profile in use needs no PIN; anything else does.
    else if (kidsAge !== undefined && profile.id === active?.id) void pick(profile.id);
    else guarded({ kind: "pick", id: profile.id });
  }

  /** Inside a Kids profile without the PIN (this page wasn't opened behind it, or it was locked again): asks first. */
  function guarded(action: PinAction) {
    if (busy) return;
    const locked = controller ? controller.kidsLocked() : kidsAge !== undefined;
    if (locked) setAskingPin(action);
    else perform(action);
  }

  function perform(action: PinAction) {
    switch (action.kind) {
      case "pick": void pick(action.id); break;
      case "manage": setManaging((m) => !m); break;
      case "add": setEditing({}); break;
    }
  }

  return (
    <div className="profiles-page">
      {onClose && (
        <button type="button" className="icon-button profiles-close" aria-label="Close" disabled={switchingTo !== undefined} onClick={onClose}>
          <CloseIcon />
        </button>
      )}
      <main className="profiles-content">
        <h1 ref={heading} className="profiles-title" tabIndex={-1}>{managing ? "Manage Profiles" : "Who's watching?"}</h1>
        <ul className="profiles-grid" style={{ "--profile-avatar": `${AVATAR}px` } as CSSProperties}>
          {snapshot.all.map((profile) => {
            // The one in use, when this was opened to change it (not when the app asks who's watching).
            const current = profile.id === active?.id && !needsPicker && !managing;
            const dimmed = switchingTo !== undefined && switchingTo !== profile.id;
            return (
              <li key={profile.id}>
                <button type="button" className={`profile-tile${dimmed ? " profile-tile-dimmed" : ""}`} disabled={busy}
                  aria-label={managing ? `Edit ${profile.name}` : profile.name} aria-current={current ? "true" : undefined}
                  onClick={() => tap(profile)}>
                  <span className={`profile-tile-picture${current ? " profile-tile-current" : ""}`}>
                    <Avatar profile={profile} photo={snapshot.photos.get(profile.id)} size={AVATAR} />
                    {managing && <span className="profile-tile-shade" aria-hidden="true" />}
                    {managing && <span className="profile-edit-badge" aria-hidden="true"><PencilIcon size={AVATAR * 0.15} /></span>}
                    {switchingTo === profile.id && <span className="profile-tile-shade" aria-hidden="true"><span className="profile-spinner" /></span>}
                  </span>
                  <span className="profile-tile-name clamp-1">{profile.name}</span>
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" className="profile-tile profile-tile-add" disabled={busy} onClick={() => guarded({ kind: "add" })}>
              <span className="profile-add-circle" aria-hidden="true"><PlusIcon size={AVATAR * 0.3} /></span>
              <span className="profile-tile-name clamp-1">Add Profile</span>
            </button>
          </li>
        </ul>
        {problem && <p className="error-text profiles-problem" role="alert">{problem}</p>}
        <button type="button" className="pill" disabled={busy} onClick={() => guarded({ kind: "manage" })}>{managing ? "Done" : "Manage Profiles"}</button>
      </main>
      {askingPin && (
        <PinPad purpose="check" frame="dialog" onCancel={() => setAskingPin(undefined)}
          onDone={() => { const action = askingPin; setAskingPin(undefined); perform(action); }} />
      )}
      {editing && (
        <Suspense fallback={null}>
          <ProfileEditor profile={editing.profile} onClose={() => setEditing(undefined)}
            // A new profile that took this browser's history is the one watching: picked as it's saved.
            onTookHistory={(id) => { setEditing(undefined); void pick(id); }} />
        </Suspense>
      )}
    </div>
  );
}
