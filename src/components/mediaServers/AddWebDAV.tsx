/** Add / Edit WebDAV Server (a port of native's AddWebDAVView): the address (it stays when editing), an optional name
 * and sign-in. Save lists the server's top folder first (webdavForm.ts, loaded on Save); Cancel stops that check.
 * The password field is emptied once saved, and the password is never logged. */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { detectLocalNetworkAccess } from "../../lib/mediaServers/serverAddress";
import { mediaServers, type WebDAVServer } from "../../lib/mediaServers/store";
import type { SourceKey } from "../../lib/mediaServers/types";
import { refreshAllLibraries } from "../../state/hooks";
import { Dialog } from "../files/Dialog";
import { MEDIA_SERVERS_TEXT as T } from "./text";
import "../../styles/mediaServers.css";

export function AddWebDAV({ onClose, onAdded, edit }: { onClose: () => void; onAdded?: (key: SourceKey) => void; edit?: WebDAVServer }) {
  const [address, setAddress] = useState(edit?.address ?? "");
  const [name, setName] = useState(edit?.name ?? "");
  const [username, setUsername] = useState(edit?.username ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const abort = useRef<AbortController>();
  const ids = { address: useId(), name: useId(), username: useId(), password: useId() };
  useEffect(() => () => abort.current?.abort(), []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const a = new AbortController();
    abort.current = a;
    setSaving(true);
    setError(undefined);
    try {
      const { saveWebDAV } = await import("./webdavForm");
      const out = await saveWebDAV({ address, name, username, password }, edit, {
        store: mediaServers, fetch: window.fetch.bind(window), page: window.location, localNetworkAccess: detectLocalNetworkAccess, signal: a.signal,
      });
      if (a.signal.aborted || !out) return;
      if ("error" in out) { setError(out.error); return; }
      setPassword("");
      void refreshAllLibraries(undefined, { only: out.key });
      onAdded?.(out.key);
      onClose();
    } catch {
      // The form's code didn't load (offline, or a newer version was deployed): nothing was saved.
      if (!a.signal.aborted) setError(T.webdavUnreachable);
    } finally {
      if (!a.signal.aborted) setSaving(false);
    }
  }
  const close = () => { abort.current?.abort(); setPassword(""); onClose(); };

  return (
    // Not `busy`: Escape always closes, and closing stops the check as Cancel does.
    <Dialog title={edit ? T.editWebDAV : T.addWebDAV} onClose={close}>
      <form className="stack-small" onSubmit={save}>
        <label htmlFor={ids.address} className="strong">{T.serverAddress}</label>
        <input id={ids.address} className="text-field" value={address} onChange={(e) => setAddress(e.target.value)} data-autofocus={edit ? undefined : true}
          inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="192.168.1.20:5005" disabled={Boolean(edit)} />
        <p className="muted small ms-text">{T.webdavAddressFooter}</p>

        <label htmlFor={ids.name} className="visually-hidden">{T.name}</label>
        <input id={ids.name} className="text-field" value={name} onChange={(e) => setName(e.target.value)} placeholder={T.name}
          autoComplete="off" data-autofocus={edit ? true : undefined} />
        <label htmlFor={ids.username} className="visually-hidden">{T.usernameOptional}</label>
        <input id={ids.username} className="text-field" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={T.usernameOptional}
          autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <label htmlFor={ids.password} className="visually-hidden">{T.password}</label>
        <input id={ids.password} className="text-field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={T.password}
          autoComplete="new-password" />
        <p className="muted small ms-text">{T.webdavSecurity}{edit ? T.webdavKeepPassword : ""}</p>

        {error && <p className="ms-problem small ms-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="pill pill-primary" disabled={!address.trim() || saving}>
            {saving && <span className="ms-spinner" aria-hidden="true" />}{T.save}
          </button>
          <button type="button" className="pill" onClick={close}>{T.cancel}</button>
        </div>
      </form>
    </Dialog>
  );
}
