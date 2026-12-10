/** Add Jellyfin Server (a port of native's AddJellyfinView): the address, then Quick Connect or a username and
 * password. It renders JellyfinSignIn's steps; the sign-in code (with the client) loads when the dialog opens. The
 * password is never logged or kept: only the token from the sign-in is stored, and the field is emptied once done.
 * `address`: signing in again to a listed server. */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { JellyfinSignIn, JellyfinSignInState } from "../../lib/mediaServers/jellyfin/signIn";
import { detectLocalNetworkAccess, REACH_ASKS } from "../../lib/mediaServers/serverAddress";
import { mediaServers } from "../../lib/mediaServers/store";
import type { ServerWrites } from "../../lib/mediaServers/storeWrites";
import type { SourceKey } from "../../lib/mediaServers/types";
import { refreshAllLibraries } from "../../state/hooks";
import { Dialog } from "../files/Dialog";
import { MEDIA_SERVERS_TEXT as T } from "./text";
import "../../styles/mediaServers.css";

export function AddJellyfin({ onClose, onAdded, address }: { onClose: () => void; onAdded?: (key: SourceKey) => void; address?: string }) {
  const flow = useRef<JellyfinSignIn>();
  const writes = useRef<ServerWrites>();
  const [ready, setReady] = useState(false);
  /** The sign-in code didn't load (offline, or a newer version was deployed). */
  const [loadFailed, setLoadFailed] = useState(false);
  const [state, setState] = useState<JellyfinSignInState>({ step: "address" });
  const [text, setText] = useState(address ?? "");
  /** The address the shown server was checked for: editing the field hides it until Continue checks again. */
  const [checked, setChecked] = useState<string>();
  const [usingPassword, setUsingPassword] = useState(false);
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const added = useRef(false);
  const ids = { address: useId(), user: useId(), password: useId() };

  useEffect(() => {
    let live = true;
    Promise.all([import("../../lib/mediaServers/jellyfin/signIn"), import("../../lib/mediaServers/storeWrites")]).then(([m, w]) => {
      if (!live) return;
      const f = new m.JellyfinSignIn({ fetch: window.fetch.bind(window), deviceID: mediaServers.deviceID(), page: window.location, localNetworkAccess: detectLocalNetworkAccess });
      f.onChange = (s) => { if (live) setState(s); };
      flow.current = f;
      writes.current = w.serverWrites(mediaServers);
      setReady(true);
    }).catch(() => { if (live) setLoadFailed(true); });
    return () => {
      live = false;
      flow.current?.cancel();
      flow.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (state.step !== "done" || added.current || !writes.current) return;
    added.current = true;
    setPassword("");
    writes.current.addJellyfin(state.server, state.token);
    const key: SourceKey = `jf:${state.server.serverID}`;
    void refreshAllLibraries(undefined, { only: key });
    onAdded?.(key);
    onClose();
  }, [state, onAdded, onClose]);

  const close = () => { flow.current?.cancel(); onClose(); };
  const check = (e: FormEvent) => {
    e.preventDefault();
    setUsingPassword(false);
    setChecked(text);
    void flow.current?.check(text);
  };
  const signIn = (e: FormEvent) => {
    e.preventDefault();
    void flow.current?.withPassword(user.trim(), password);
  };

  const busy = state.step === "checking" || state.step === "signingIn";
  const choice = state.step === "choose" && checked === text ? state : undefined;
  const failed = state.step === "failed" ? state : undefined;
  return (
    // Not `busy`: Escape always closes, and closing stops a check or a sign-in as Cancel does.
    <Dialog title={T.addJellyfin} onClose={close}>
      <form className="stack-small" onSubmit={check}>
        <label htmlFor={ids.address} className="strong">{T.serverAddress}</label>
        <div className="settings-field-row">
          <input id={ids.address} className="text-field" value={text} onChange={(e) => setText(e.target.value)} data-autofocus
            inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="http://192.168.1.10:8096"
            disabled={busy || state.step === "waiting"} />
          <button type="submit" className="pill pill-small" disabled={!ready || !text.trim() || busy || state.step === "waiting"}>
            {state.step === "checking" && <span className="ms-spinner" aria-hidden="true" />}{T.continue}
          </button>
        </div>
        <p className="muted small ms-text">{T.jellyfinAddressFooter}</p>
      </form>

      {choice && (
        <section className="stack-small" aria-label={choice.serverName}>
          <p className="ms-server"><span className="ms-check" aria-hidden="true">✓</span>{choice.serverName}</p>
          {choice.reach === "localNetwork" && <p className="ms-note small">{REACH_ASKS}</p>}
          {choice.quickConnect && !usingPassword ? (
            <div className="actions">
              <button type="button" className="pill pill-primary" onClick={() => void flow.current?.withQuickConnect()}>{T.useQuickConnect}</button>
              <button type="button" className="pill" onClick={() => setUsingPassword(true)}>{T.signInWithPassword}</button>
            </div>
          ) : (
            <form className="stack-small" onSubmit={signIn}>
              <label htmlFor={ids.user} className="visually-hidden">{T.username}</label>
              {/* The password is never stored (spec 2.2): nothing invites the browser to save it either. */}
              <input id={ids.user} className="text-field" value={user} onChange={(e) => setUser(e.target.value)} placeholder={T.username}
                autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus />
              <label htmlFor={ids.password} className="visually-hidden">{T.password}</label>
              <input id={ids.password} className="text-field" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder={T.password} autoComplete="new-password" />
              <div className="actions">
                <button type="submit" className="pill pill-primary" disabled={!user.trim()}>{T.signIn}</button>
              </div>
            </form>
          )}
        </section>
      )}

      {state.step === "waiting" && (
        <section className="stack-small" aria-label={state.serverName}>
          <p className="ms-code"><span aria-hidden="true">{state.code}</span><span className="visually-hidden">{state.code.split("").join(" ")}</span></p>
          <p className="muted small ms-text">{T.quickConnectHelp}</p>
          <div className="ms-working small">
            <span className="ms-spinner" aria-hidden="true" />
            <span>{T.waitingForApproval}</span>
            <button type="button" className="pill pill-small" onClick={() => flow.current?.cancel()}>{T.cancel}</button>
          </div>
        </section>
      )}

      {state.step === "signingIn" && <div className="ms-working"><span className="ms-spinner" aria-hidden="true" /></div>}

      {loadFailed && <p className="ms-problem small ms-text" role="alert">{T.jellyfinCouldntSignIn}</p>}
      {failed && (
        <div className="ms-failed">
          <p className="ms-problem small ms-text" role="alert">{failed.message}</p>
          {failed.back === "choose" && <button type="button" className="pill pill-small" onClick={() => flow.current?.back()}>{T.back}</button>}
        </div>
      )}

      <div className="actions">
        <button type="button" className="pill" onClick={close}>{T.cancel}</button>
      </div>
    </Dialog>
  );
}
