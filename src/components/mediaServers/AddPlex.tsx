/** Add Plex Account (a port of native's AddPlexView): a code to enter at plex.tv/link, then the account and its
 * servers are kept and the shown servers read. A sign-in starts when the dialog opens; Cancel or closing ends it, so
 * nothing is added afterwards (also when it finished just before the close). plex.tv's client loads with the dialog.
 * One PIN per dialog, StrictMode included: the sign-in starts after plex.tv's client loads, and the first mount's
 * cleanup has run by then (`live` is false), so only the second mount asks plex.tv. */
import { useEffect, useRef, useState } from "react";
import { PLEX_TEXT, PlexPinSignIn, type PlexSignInState } from "../../lib/mediaServers/plex/signIn";
import { mediaServers } from "../../lib/mediaServers/store";
import type { SourceKey } from "../../lib/mediaServers/types";
import { refreshAllLibraries } from "../../state/hooks";
import { Dialog } from "../files/Dialog";
import { MEDIA_SERVERS_TEXT as T } from "./text";
import "../../styles/mediaServers.css";

export function AddPlex({ onClose, onAdded }: { onClose: () => void; onAdded?: (key: SourceKey) => void }) {
  const flow = useRef<PlexPinSignIn>();
  const [state, setState] = useState<PlexSignInState>({ step: "asking" });
  const added = useRef(false);
  /** Mounted: a sign-in that finishes after the dialog closed isn't kept. */
  const open = useRef(true);

  useEffect(() => {
    let live = true;
    open.current = true;
    import("../../lib/mediaServers/plex/plexTV").then(({ PlexTV }) => {
      if (!live) return;
      const f = new PlexPinSignIn({ tv: new PlexTV({ deviceID: mediaServers.deviceID(), fetch: window.fetch.bind(window) }) });
      f.onChange = (s) => { if (live) setState(s); };
      flow.current = f;
      void f.start();
    }).catch(() => { if (live) setState({ step: "failed", message: PLEX_TEXT.failed }); });
    return () => {
      live = false;
      open.current = false;
      // Stops polling; the sign-in leaves its state as it was (this dialog is gone with it).
      flow.current?.cancel();
      flow.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (state.step !== "done" || added.current) return;
    added.current = true;
    import("./serverActions").then((m) => {
      if (!open.current) return;
      const keys = m.plexSignedIn(mediaServers, state, Date.now());
      for (const key of keys) {
        void refreshAllLibraries(undefined, { only: key });
        onAdded?.(key);
      }
      onClose();
    }).catch(() => { if (open.current) { added.current = false; setState({ step: "failed", message: PLEX_TEXT.failed }); } });
  }, [state, onAdded, onClose]);

  const close = () => { open.current = false; flow.current?.cancel(); onClose(); };
  return (
    <Dialog title={T.addPlex} onClose={close}>
      {state.step === "asking" && <div className="ms-working"><span className="ms-spinner" aria-hidden="true" /><span>{PLEX_TEXT.asking}</span></div>}
      {state.step === "code" && (
        <section className="stack-small">
          <p className="ms-code"><span aria-hidden="true">{state.code}</span><span className="visually-hidden">{`Code ${state.code.split("").join(" ")}`}</span></p>
          <p className="muted ms-text">{PLEX_TEXT.enterCode}</p>
          <div className="ms-working small"><span className="ms-spinner" aria-hidden="true" /><span>{PLEX_TEXT.waiting}</span></div>
          <div className="actions">
            <a className="pill pill-primary" href={PLEX_TEXT.link} target="_blank" rel="noopener noreferrer">{PLEX_TEXT.openLink}</a>
          </div>
        </section>
      )}
      {(state.step === "signingIn" || state.step === "done") && <div className="ms-working"><span className="ms-spinner" aria-hidden="true" /></div>}
      {state.step === "failed" && (
        <div className="ms-failed">
          <p className="ms-problem small ms-text" role="alert">{state.message}</p>
          <button type="button" className="pill pill-small" onClick={() => void flow.current?.start()} disabled={!flow.current}>{T.tryAgain}</button>
        </div>
      )}
      <div className="actions">
        <button type="button" className="pill" onClick={close}>{T.cancel}</button>
      </div>
    </Dialog>
  );
}
