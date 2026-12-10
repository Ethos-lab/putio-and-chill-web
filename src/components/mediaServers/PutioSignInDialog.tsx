/** "Sign in to put.io": the code panel (loaded when the dialog opens) in a dialog that closes once signed in.
 * Settings' account card, Settings → Media Servers and the welcome flow open it. */
import { lazy, Suspense } from "react";
import { Dialog } from "../files/Dialog";
import { MEDIA_SERVERS_TEXT } from "./text";

const PutioCodeSignIn = lazy(() => import("../PutioCodeSignIn").then((m) => ({ default: m.PutioCodeSignIn })));

export function PutioSignInDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title={MEDIA_SERVERS_TEXT.signInPutio} onClose={onClose}>
      <Suspense fallback={<div className="device-code" aria-hidden="true">······</div>}>
        <PutioCodeSignIn compact onSignedIn={onClose} />
      </Suspense>
      <div className="actions">
        <button type="button" className="pill" onClick={onClose}>{MEDIA_SERVERS_TEXT.cancel}</button>
      </div>
    </Dialog>
  );
}
