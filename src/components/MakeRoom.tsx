import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { image, type CatalogItem } from "../api/tmdb";
import type { PutioClient, PutioTransfer } from "../api/putio";
import { bytes } from "../lib/format";
import { library } from "../lib/library";
import { candidateDetail, freedBy, requiredSpace, seenText, shortfall, type RoomCandidate, type RoomTarget } from "../lib/makeRoom";
import { canMakeRoom, freeSpace, makeRoomOnPutio, makeRoomWithoutAsking, neededFor, offerExplanation, offerMessage, offerTitle, planFor, type RoomOffer } from "../lib/makeRoomRun";
import { trashNote } from "../lib/makeRoomText";
import { playingFileID } from "../lib/nowPlaying";
import { myListItems } from "../lib/myList";
import type { RoomOutcome } from "../lib/retryDownloads";
import { loadSettings, makeRoomMode, makeRoomSettings, updateSettings } from "../lib/settings";
import { busyFolders } from "../lib/transfers";
import { refreshLibrary } from "../state/hooks";
import { currentTransfers } from "../state/transfers";
import { CloseIcon } from "./Icons";
import "../styles/makeroom.css";

/** A Get the user chose not to make room for (or couldn't): nothing was sent, and it was already said why. */
export class NotEnoughSpace extends Error {}

/** Folders queued or running downloads save into (never deleted to make room): put.io's list read fresh, else the
 * app-wide watcher's last one. */
async function savingFolders(putio: PutioClient): Promise<number[]> {
  const live: PutioTransfer[] = await putio.transfers().catch(() => currentTransfers().live);
  return busyFolders(live);
}

interface Wanted { title: string; kind: CatalogItem["kind"]; tmdbID: number; season?: number; episode?: number }

/** What could go for `size` bytes that don't fit in `avail`, keeping what's there of every target; undefined when
 * they fit, or the size is unknown. */
async function offerFor(putio: PutioClient, title: string, size: number, avail: number, targets: RoomTarget[]): Promise<RoomOffer | undefined> {
  const missing = shortfall(size, avail);
  if (missing === undefined) return undefined;
  if (makeRoomMode(loadSettings()) === "off") return { title, size, avail };
  const plan = await planFor(putio, missing, {
    entries: library.entries, isWatched: (id) => library.isWatched(id), resumeSeconds: (e) => library.resumeSeconds(e),
    myList: myListItems(), target: targets[0], otherTargets: targets.slice(1), busyFolders: await savingFolders(putio),
    lastSeen: (id) => library.lastSeen(id), playingFileID: playingFileID(),
  });
  return { title, size, avail, plan };
}

/** The offer for a download of `size` that doesn't fit (free space read fresh); undefined when it fits, or the size
 * or free space is unknown. */
export async function roomOffer(putio: PutioClient, size: number | undefined, target: Wanted): Promise<RoomOffer | undefined> {
  if (size === undefined) return undefined;
  const avail = await freeSpace(putio);
  if (avail === undefined) return undefined;
  return offerFor(putio, offerTitle(target.title, target.kind, target.season, target.episode), size, avail, [target]);
}

/** Makes room for a download that doesn't fit, then runs `run` (the send or retry): by asking, or by itself when
 * Settings says so and enough can go (`again` reads the offer afresh first). Resolves with what to tell the user ("":
 * nothing to add); undefined when the user said no or it couldn't be done, which the dialog has already said. */
export async function makeRoomFor(offer: RoomOffer, putio: PutioClient, again: () => Promise<RoomOffer | undefined>, run: () => Promise<unknown>): Promise<string | undefined> {
  if (makeRoomMode(loadSettings()) !== "automatic" || !canMakeRoom(offer)) return askToMakeRoom(offer, putio, run);
  const result = await makeRoomWithoutAsking({
    again, run,
    make: (o) => makeRoomOnPutio(putio, o.plan, new Set(o.plan.suggested), requiredSpace(o.size), o.title),
    onDeleted: ({ forgotten }) => { library.forget(forgotten); void refreshLibrary(putio, true); },
  });
  return result.kind === "ask" ? askToMakeRoom(result.offer, putio, run) : result.note;
}

/** Shows the make-room question over the page. Resolves with what to tell the user once room was made and `run`
 * went through; undefined when the user cancelled or it couldn't be done. */
function askToMakeRoom(offer: RoomOffer, putio: PutioClient, run: () => Promise<unknown>): Promise<string | undefined> {
  return new Promise((resolve) => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const root = createRoot(element);
    const close = (result?: string) => { root.unmount(); element.remove(); resolve(result); };
    root.render(<StrictMode><MakeRoomDialog offer={offer} putio={putio} run={run} onClose={close} /></StrictMode>);
  });
}

/** For transfers put.io stopped for lack of space: room for all of them together, then `run` retries them. A size
 * put.io never said isn't counted (put.io decides). */
export async function makeRoomToRetry(putio: PutioClient, short: { transfer: PutioTransfer; target: Wanted }[], run: () => Promise<void>): Promise<RoomOutcome> {
  const size = short.reduce((sum, s) => sum + Math.max(s.transfer.size ?? 0, 0), 0);
  const first = short[0].target;
  const title = short.length > 1 ? `${short.length} downloads` : offerTitle(first.title, first.kind, first.season, first.episode);
  const read = async (): Promise<RoomOffer | undefined> => {
    const avail = await freeSpace(putio);
    if (avail === undefined) throw new Error("Couldn't reach put.io. Try again.");
    const offer = await offerFor(putio, title, size, avail, short.map((s) => s.target));
    return offer && { ...offer, retrying: short.length };
  };
  const offer = await read();
  if (!offer) {
    await run();
    return { kind: "retried" };
  }
  const note = await makeRoomFor(offer, putio, read, run);
  return note === undefined ? { kind: "declined" } : { kind: "retried", ...(note ? { note } : {}) };
}

type Phase = { kind: "choosing" } | { kind: "working"; text: string } | { kind: "failed"; message: string };

function MakeRoomDialog({ offer, putio, run, onClose }: { offer: RoomOffer; putio: PutioClient; run: () => Promise<unknown>; onClose: (result?: string) => void }) {
  const [selection, setSelection] = useState(() => new Set(offer.plan?.suggested ?? []));
  const [phase, setPhase] = useState<Phase>(offer.failure ? { kind: "failed", message: offer.failure } : { kind: "choosing" });
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const changed = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const needed = neededFor(offer);
  const freed = offer.plan ? freedBy(offer.plan, selection) : 0;
  const working = phase.kind === "working";
  const canDelete = phase.kind === "choosing" && canMakeRoom(offer) && selection.size > 0 && freed >= needed;
  const explanation = offerExplanation(offer);

  const close = (result?: string) => {
    if (working) return;
    // Something went: the library reads put.io again (what went is already off the screen).
    if (changed.current) void refreshLibrary(putio, true);
    onClose(result);
  };

  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function toggle(id: number) {
    if (phase.kind !== "choosing") return;
    const next = new Set(selection);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelection(next);
  }

  async function confirm() {
    if (!canDelete || !offer.plan) return;
    if (dontAskAgain) updateSettings(makeRoomSettings("automatic"));
    setPhase({ kind: "working", text: "Checking…" });
    const made = await makeRoomOnPutio(putio, offer.plan, selection, requiredSpace(offer.size), offer.title, { onStep: (text) => setPhase({ kind: "working", text }) });
    if (made.titles.length) { library.forget(made.forgotten); changed.current = true; }
    if (made.kind === "failed") { setPhase({ kind: "failed", message: made.message ?? "" }); return; }
    setPhase({ kind: "working", text: "Sending to put.io…" });
    try {
      await run();
    } catch {
      setPhase({ kind: "failed", message: `Made room, but couldn't send ${offer.title} to put.io. Try ${offer.retrying ? "Retry" : "Get"} again.` });
      return;
    }
    if (changed.current) void refreshLibrary(putio, true);
    onClose(`Freed ${bytes(made.freed)} · Getting ${offer.title}`);
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={() => close()}>
      <div className="dialog dialog-small make-room" role="dialog" aria-modal="true" aria-label="Not enough space on put.io" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <div className="eyebrow">MAKE ROOM</div>
            <h2>Not enough space on put.io</h2>
          </div>
          <button ref={closeButton} type="button" className="icon-button" aria-label="Cancel" disabled={working} onClick={() => close()}><CloseIcon /></button>
        </div>
        <p>{offerMessage(offer)}</p>

        {phase.kind === "choosing" && (
          <>
            {explanation ? <p className="error-text">{explanation}</p> : <p className="muted">Delete these to make room? The ones unseen longest go first.</p>}
            {!explanation && (
              <ul className="make-room-list">
                {offer.plan!.candidates.map((c) => <CandidateRow key={c.id} candidate={c} selected={selection.has(c.id)} onToggle={() => toggle(c.id)} />)}
              </ul>
            )}
            {explanation ? (
              <div className="make-room-actions"><button type="button" className="pill pill-primary" onClick={() => close()}>OK</button></div>
            ) : (
              <>
                <div className="make-room-total small">
                  <span className={freed >= needed ? "good" : "error-text"}>Frees {bytes(freed)}</span>
                  <span className="muted">Needs {bytes(needed)}</span>
                </div>
                <label className="make-room-again small">
                  <input type="checkbox" checked={dontAskAgain} onChange={(e) => setDontAskAgain(e.target.checked)} />
                  Don't ask again, delete like this automatically
                </label>
                <div className="make-room-actions">
                  <button type="button" className="pill" onClick={() => close()}>Cancel</button>
                  <button type="button" className="pill pill-primary pill-danger-text" disabled={!canDelete} onClick={() => void confirm()}>{offer.retrying ? "Delete & Retry" : "Delete & Get"}</button>
                </div>
                <p className="muted small">{trashNote}</p>
              </>
            )}
          </>
        )}

        {phase.kind === "working" && <p className="muted" role="status">{phase.text}</p>}

        {phase.kind === "failed" && (
          <>
            <p className="error-text">{phase.message}</p>
            <div className="make-room-actions"><button type="button" className="pill pill-primary" onClick={() => close()}>OK</button></div>
          </>
        )}
      </div>
    </div>
  );
}

function CandidateRow({ candidate: c, selected, onToggle }: { candidate: RoomCandidate; selected: boolean; onToggle: () => void }) {
  const detail = candidateDetail(c);
  return (
    <li>
      <label className="make-room-row">
        <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Delete ${c.title}${detail ? ` ${detail}` : ""}`} />
        {c.posterPath ? <img src={image(c.posterPath, "w185")} alt="" /> : <div className="make-room-poster" />}
        <span className="make-room-text">
          <span className="strong clamp-1">{c.title}</span>
          {detail && <span className="small">{detail}</span>}
          <span className="small muted clamp-1">{seenText(c)}</span>
        </span>
        <span className="small strong">{bytes(c.size)}</span>
      </label>
    </li>
  );
}
