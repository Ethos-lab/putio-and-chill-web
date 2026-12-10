import { lazy, Suspense } from "react";
import { Logo } from "../components/Icons";

// The code panel loads with this page only (it's shown after put.io revoked a sign-in, or in a dialog).
const PutioCodeSignIn = lazy(() => import("../components/PutioCodeSignIn").then((m) => ({ default: m.PutioCodeSignIn })));

/** put.io stopped accepting the sign-in (revoked or expired): sign in again with a code, or go on without put.io
 * (the media servers and this browser's library stay). */
export function SignIn({ onContinue }: { onContinue: () => void }) {
  return (
    <main className="signin">
      <div className="signin-card">
        <Logo size={56} />
        <h1 className="display-small">Putio &amp; Chill</h1>
        <p className="muted">put.io signed you out.</p>
        <Suspense fallback={<div className="device-code" aria-hidden="true">······</div>}>
          <PutioCodeSignIn />
        </Suspense>
        <button type="button" className="pill" onClick={onContinue}>Continue without put.io</button>
      </div>
    </main>
  );
}
