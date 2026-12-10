/** "Sign out of put.io?" asked in place (Settings' account card, Settings → Media Servers). Inside a Kids profile
 * that's locked, the parent PIN comes first. */
import { useState } from "react";
import { useProfiles } from "../../state/profiles";
import { useSession } from "../../state/session";
import { PinPad } from "../profiles/PinPad";

export function PutioSignOutConfirm({ onCancel }: { onCancel: () => void }) {
  const session = useSession();
  const { controller, kidsAge } = useProfiles();
  const [askingPin, setAskingPin] = useState(false);
  // Without the profile code yet, a Kids profile applied last counts (it fails closed).
  const signOut = () => {
    if (controller ? controller.kidsLocked() : kidsAge !== undefined) setAskingPin(true);
    else session.signOut();
  };
  return (
    <>
      <div className="settings-confirm" role="alertdialog" aria-label="Sign out of put.io?">
        <span>Sign out of put.io? This browser forgets your put.io library and profiles. Your media servers stay.</span>
        <div className="chips">
          <button type="button" className="pill pill-small" onClick={onCancel}>Cancel</button>
          <button type="button" className="pill pill-small pill-danger" onClick={signOut}>Sign Out</button>
        </div>
      </div>
      {askingPin && <PinPad purpose="check" frame="dialog" onCancel={() => setAskingPin(false)} onDone={() => { setAskingPin(false); session.signOut(); }} />}
    </>
  );
}
