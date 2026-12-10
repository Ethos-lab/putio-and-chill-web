/** Settings → Media Servers (a port of native's MediaServersView, spec 2.11): put.io and the Jellyfin servers, the
 * Plex account and its servers, WebDAV servers, folders on this computer, and adding more. The words and the rows'
 * lines are in mediaServers/text.ts; removals and the Plex toggle in serverActions.ts (loaded when used); the add
 * dialogs load when opened. */
import { lazy, Suspense, useCallback, useEffect, useReducer, useState, type ReactNode } from "react";
import { askPermission, folderAccessSupported, indexedDBHandles, permissionOf } from "../../lib/mediaServers/folders/access";
import type { SourceReadStatus } from "../../lib/mediaServers/refresh";
import { mediaServers, useMediaServers, type FolderRecord, type JellyfinServer, type PlexServerRecord, type WebDAVServer } from "../../lib/mediaServers/store";
import type { SourceKey } from "../../lib/mediaServers/types";
import { refreshAllLibraries, useAccount, useLibrary, useToast } from "../../state/hooks";
import { useSession } from "../../state/session";
import { ConfirmDialog } from "../files/Dialog";
import { addFolder } from "../mediaServers/addFolder";
import { PutioSignInDialog } from "../mediaServers/PutioSignInDialog";
import { footerWithHelp, MEDIA_SERVERS_TEXT as T, plexConnectionKind, serverRowState, WEBDAV_HELP_URL, type RowState } from "../mediaServers/text";
import { Group, glyphs } from "./Controls";
import { PutioSignOutConfirm } from "./PutioSignOut";
import "../../styles/mediaServers.css";

const AddJellyfin = lazy(() => import("../mediaServers/AddJellyfin").then((m) => ({ default: m.AddJellyfin })));
const AddPlex = lazy(() => import("../mediaServers/AddPlex").then((m) => ({ default: m.AddPlex })));
const AddWebDAV = lazy(() => import("../mediaServers/AddWebDAV").then((m) => ({ default: m.AddWebDAV })));
const actions = () => import("../mediaServers/serverActions");

type Opened = { kind: "putio" } | { kind: "jellyfin"; address?: string } | { kind: "plex" } | { kind: "webdav"; edit?: WebDAVServer };
type Removal = { kind: "jellyfin" | "webdav" | "folder"; id: string; name: string } | { kind: "plexAccount" };

/** Native's row colours, from the hub's palette. */
const COLOR = { putio: "#a855f7", jellyfin: "#3b82f6", plex: "#f97316", webdav: "#14b8a6", folder: "#06b6d4" };

/** Each server's last read this page load (refresh.ts, loaded when the page first shows). */
function useReadStatuses(): { get: (key: SourceKey) => SourceReadStatus | undefined; version: number } {
  const [mod, setMod] = useState<typeof import("../../lib/mediaServers/refresh")>();
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let live = true;
    import("../../lib/mediaServers/refresh").then((m) => { if (live) setMod(m); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => mod?.sourceReadStatus.subscribe(bump), [mod]);
  return { get: (key) => mod?.sourceReadStatus.get(key), version };
}

type FolderAccess = { handle: FileSystemDirectoryHandle; permission: PermissionState } | "missing";
/** Each folder's handle and whether this page may read it now (Chrome asks again after a reload). */
function useFolderAccess(folders: FolderRecord[], readVersion: number) {
  const [access, setAccess] = useState<Map<string, FolderAccess>>(new Map());
  const [checks, recheck] = useReducer((n: number) => n + 1, 0);
  const ids = folders.map((f) => f.id).join("\n");
  useEffect(() => {
    let live = true;
    void Promise.all(ids.split("\n").filter(Boolean).map(async (id): Promise<[string, FolderAccess]> => {
      const handle = await indexedDBHandles.get(id).catch(() => undefined);
      if (!handle) return [id, "missing"];
      return [id, { handle, permission: await permissionOf(handle).catch((): PermissionState => "prompt") }];
    })).then((list) => { if (live) setAccess(new Map(list)); });
    return () => { live = false; };
  }, [ids, checks, readVersion]);
  return { access, recheck };
}

export function MediaServersPage() {
  const list = useMediaServers();
  const library = useLibrary();
  const { putio } = useSession();
  const account = useAccount().data;
  const toast = useToast();
  const statuses = useReadStatuses();
  const { access, recheck } = useFolderAccess(list.folders, statuses.version);
  const [opened, setOpened] = useState<Opened>();
  const [removal, setRemoval] = useState<Removal>();
  const [removing, setRemoving] = useState(false);
  const [confirmPutio, setConfirmPutio] = useState(false);
  const [toggling, setToggling] = useState<string>();
  const close = useCallback(() => setOpened(undefined), []);
  const count = (key: SourceKey) => library.sourceStatus(key)?.count ?? 0;
  const plexSignedIn = Boolean(list.plexAccount && mediaServers.secret("plex.account"));

  async function remove(r: Removal) {
    setRemoving(true);
    try {
      await (await actions()).removeServer(r.kind === "plexAccount" ? r : { kind: r.kind, id: r.id });
      setRemoval(undefined);
    } catch {
      toast(T.changeFailed);
    } finally {
      setRemoving(false);
    }
  }

  function setShown(server: PlexServerRecord, shown: boolean) {
    setToggling(server.serverID);
    actions().then((m) => m.setPlexShown(server.serverID, shown))
      .then((key) => { if (key) void refreshAllLibraries(undefined, { only: key }); })
      .catch(() => toast(T.changeFailed))
      .finally(() => setToggling(undefined));
  }

  /** Asks for read access from the click (the browser needs it), then reads the folder. */
  function allowAccess(folder: FolderRecord) {
    const a = access.get(folder.id);
    if (!a || a === "missing") return;
    void askPermission(a.handle).then((granted) => {
      recheck();
      if (granted) void refreshAllLibraries(undefined, { only: `dir:${folder.id}` });
    }).catch(() => recheck());
  }

  function onAddFolder() {
    addFolder().then((out) => { if (out && "message" in out) toast(out.message); }).catch(() => {});
  }

  const jellyfinRow = (s: JellyfinServer) => {
    const key = `jf:${s.serverID}`;
    const state = serverRowState({ kind: "jellyfin", userName: s.userName, count: count(key), status: statuses.get(key), signedIn: Boolean(mediaServers.secret(`jellyfin.${s.serverID}`)) });
    return (
      <ServerRow key={key} icon={glyphs.play} color={COLOR.jellyfin} title={s.name} state={state} onAction={() => setOpened({ kind: "jellyfin", address: s.address })}>
        <button type="button" className="pill pill-small" onClick={() => setRemoval({ kind: "jellyfin", id: s.serverID, name: s.name })}>{T.remove}</button>
      </ServerRow>
    );
  };

  const plexRow = (s: PlexServerRecord) => {
    const key = `px:${s.serverID}`;
    const state = serverRowState({
      kind: "plex", connection: plexConnectionKind(s), signedIn: plexSignedIn && Boolean(mediaServers.secret(`plex.${s.serverID}`)),
      status: s.isHidden ? undefined : statuses.get(key),
    });
    return (
      <ServerRow key={key} icon={glyphs.play} color={COLOR.plex} title={s.name} state={state} onAction={() => setOpened({ kind: "plex" })}>
        <label className="ms-toggle muted small">
          {T.showInLibrary}
          <input type="checkbox" role="switch" className="switch" aria-label={`Show ${s.name} in Library`} title={T.plexFooter}
            checked={!s.isHidden} disabled={toggling === s.serverID} onChange={(e) => setShown(s, e.target.checked)} />
        </label>
      </ServerRow>
    );
  };

  const webdavRow = (s: WebDAVServer) => {
    const key = `dav:${s.id}`;
    const state = serverRowState({
      kind: "webdav", userName: s.username, host: hostWithPort(s.address), count: count(key), status: statuses.get(key),
      signedIn: !(s.username && s.hasPassword && mediaServers.secret(`webdav.${s.id}`) === undefined),
    });
    return (
      <ServerRow key={key} icon={glyphs.drive} color={COLOR.webdav} title={s.name} state={state} onAction={() => setOpened({ kind: "webdav", edit: s })}>
        <button type="button" className="pill pill-small" onClick={() => setOpened({ kind: "webdav", edit: s })}>{T.edit}</button>
        <button type="button" className="pill pill-small" onClick={() => setRemoval({ kind: "webdav", id: s.id, name: s.name })}>{T.remove}</button>
      </ServerRow>
    );
  };

  const folderRow = (f: FolderRecord) => {
    const key = `dir:${f.id}`;
    const a = access.get(f.id);
    const asking = a !== undefined && a !== "missing" && a.permission !== "granted";
    const status: SourceReadStatus | undefined = asking ? { state: "failed", reason: "permission", at: 0 } : statuses.get(key);
    const state = serverRowState({ kind: "folder", count: count(key), status, signedIn: a !== "missing" });
    return (
      <ServerRow key={key} icon={glyphs.folder} color={COLOR.folder} title={f.name} state={state} onAction={() => allowAccess(f)}>
        <button type="button" className="pill pill-small" onClick={() => setRemoval({ kind: "folder", id: f.id, name: f.name })}>{T.remove}</button>
      </ServerRow>
    );
  };

  const help = footerWithHelp(T.browserFooter);
  return (
    <>
      <Group footer={T.footer}>
        <ServerRow icon={glyphs.cloud} color={COLOR.putio} title="put.io"
          state={{ text: putio ? (account?.username ? T.signedInAs(account.username) : T.signedIn) : T.notSignedIn, problem: false }}>
          {putio
            ? !confirmPutio && <button type="button" className="pill pill-small pill-danger" onClick={() => setConfirmPutio(true)}>{T.signOut}</button>
            : <button type="button" className="pill pill-small pill-primary" onClick={() => setOpened({ kind: "putio" })}>{T.signIn}</button>}
        </ServerRow>
        {putio && confirmPutio && <div className="settings-item"><PutioSignOutConfirm onCancel={() => setConfirmPutio(false)} /></div>}
        {list.jellyfin.map(jellyfinRow)}
      </Group>

      {list.plexAccount && (
        <Group title={T.plex} footer={T.plexFooter}>
          <ServerRow icon={glyphs.play} color={COLOR.plex} title={T.plex}
            state={plexSignedIn ? { text: T.signedInAs(list.plexAccount.username), problem: false } : { text: T.signInAgain, problem: true, action: "signIn" }}
            onAction={() => setOpened({ kind: "plex" })} />
          {list.plexServers.map(plexRow)}
          <button type="button" className="settings-item ms-danger" onClick={() => setRemoval({ kind: "plexAccount" })}>{T.removeAccount}</button>
        </Group>
      )}

      {list.webdav.length > 0 && <Group title={T.webdav}>{list.webdav.map(webdavRow)}</Group>}
      {list.folders.length > 0 && <Group title={T.folders}>{list.folders.map(folderRow)}</Group>}

      <Group footer={folderAccessSupported() ? undefined : T.foldersUnsupported}>
        <AddButton label={T.addJellyfin} onClick={() => setOpened({ kind: "jellyfin" })} />
        {!list.plexAccount && <AddButton label={T.addPlex} onClick={() => setOpened({ kind: "plex" })} />}
        <AddButton label={T.addWebDAV} onClick={() => setOpened({ kind: "webdav" })} />
        {folderAccessSupported() && <AddButton label={T.addFolder} onClick={onAddFolder} />}
      </Group>

      <p className="settings-footer muted small">
        {help.before}{help.link && <a href={WEBDAV_HELP_URL} target="_blank" rel="noopener noreferrer">{help.link}</a>}{help.after}
      </p>

      {opened?.kind === "putio" && <PutioSignInDialog onClose={close} />}
      <Suspense fallback={null}>
        {opened?.kind === "jellyfin" && <AddJellyfin onClose={close} address={opened.address} />}
        {opened?.kind === "plex" && <AddPlex onClose={close} />}
        {opened?.kind === "webdav" && <AddWebDAV onClose={close} edit={opened.edit} />}
      </Suspense>
      {removal && (
        <ConfirmDialog
          title={removal.kind === "plexAccount" ? T.removePlexTitle : T.removeTitle(removal.name)}
          message={removal.kind === "plexAccount" ? T.removePlexBody : removal.kind === "folder" ? T.removeFolderBody : T.removeBody}
          confirm={T.remove} busy={removing} onConfirm={() => void remove(removal)} onClose={() => setRemoval(undefined)}
        />
      )}
    </>
  );
}

/** The host and its port, as the row shows it (native: host:port). */
const hostWithPort = (address: string) => { try { return new URL(address).host; } catch { return address; } };

/** A server's row: its icon, name and line (a problem in red; one with an action is a button), and its controls. */
function ServerRow({ icon, color, title, state, onAction, children }: {
  icon: ReactNode; color: string; title: string; state: RowState; onAction?: () => void; children?: ReactNode;
}) {
  const line = state.action && onAction
    ? <button type="button" className="link-button ms-detail ms-problem small" onClick={onAction}>{state.text}</button>
    : state.text && <span className={`ms-detail small ${state.problem ? "ms-problem" : "muted"}`}>{state.text}</span>;
  return (
    <div className="settings-item ms-row">
      <span className="settings-icon" style={{ background: color }} aria-hidden="true">{icon}</span>
      <span className="settings-text">
        <span className="strong">{title}</span>
        {line}
      </span>
      {children && <div className="settings-control">{children}</div>}
    </div>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="settings-item ms-add" onClick={onClick}>
      <span aria-hidden="true">{glyphs.plus}</span>
      {label}
    </button>
  );
}
