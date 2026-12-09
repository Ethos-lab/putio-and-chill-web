/** The PIN pad (native `PinPadView`): four dots, the notice line, digits 0–9, Delete, "Forgot PIN?" (put.io's code
 * sign-in with the account this app uses) and Cancel. Keyboard digits and Backspace type too. `frame`: a full page
 * (the gates) or a dialog (Who's watching?, the editor, Change PIN). */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { pollDeviceCode, PutioClient, requestDeviceCode } from "../../api/putio";
import { forgotPinSignIn } from "../../lib/kids/forgotPin";
import { PIN_DIGITS } from "../../lib/kids/kidsPin";
import {
  afterForgot, canForget, deleteDigit, keysEnabled, pinNotice, pinTitle, startPin, tickLock, typeDigit, type PinActions, type PinEntry,
  type PinPurpose,
} from "../../lib/kids/pinEntry";
import type { KidsPinState } from "../../lib/profiles/controller";
import { PUTIO_APP_ID } from "../../lib/putioApp";
import { useProfiles } from "../../state/profiles";
import { useSession } from "../../state/session";
import { Dialog } from "../files/Dialog";

const KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** `onDone` runs once it's through (checked, or the new PIN set); Cancel only closes it. */
export function PinPad({ purpose, onDone, onCancel, frame }: { purpose: PinPurpose; onDone: () => void; onCancel: () => void; frame: "page" | "dialog" }) {
  const { controller } = useProfiles();
  const { putio } = useSession();
  const [entry, setEntry] = useState<PinEntry>(() => startPin(purpose, controller?.kidsPinLockedSeconds()));
  const current = useRef(entry);
  const show = useCallback((e: PinEntry) => { current.current = e; setEntry(e); }, []);
  /** A digit is being checked or set: further keys wait. */
  const working = useRef(false);
  /** "Forgot PIN?" under way: the code once put.io gave one. */
  const [forgot, setForgot] = useState<{ code?: string }>();
  /** Stops the Forgot PIN? under way (Cancel, or the pad going). */
  const forgotStop = useRef<AbortController>();
  const live = useRef(true);
  const done = useRef(onDone);
  done.current = onDone;
  const box = useRef<HTMLDivElement>(null);
  // Without the profile code yet nothing can be checked or set (it never lets anyone through).
  const state: KidsPinState = controller?.kidsPinState() ?? "notRead";

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      forgotStop.current?.abort();
    };
  }, []);

  // The lock's countdown, read again each second until it's over.
  const locked = entry.lockedSeconds !== undefined;
  useEffect(() => {
    if (!locked || !controller) return;
    const timer = setInterval(() => show(tickLock(current.current, controller.kidsPinLockedSeconds())), 1000);
    return () => clearInterval(timer);
  }, [locked, controller, show]);

  // The page frame takes the keyboard at once (the dialog focuses it itself).
  useEffect(() => { if (frame === "page") box.current?.focus(); }, [frame]);

  const actions: PinActions = {
    check: async (pin) => controller ? controller.checkKidsPin(pin) : { kind: "noPin" },
    set: async (pin) => controller ? controller.setKidsPin(pin) : false,
    problem: () => controller?.view().profiles.problem,
  };

  async function press(digit: number) {
    const before = current.current;
    if (working.current || forgot || !keysEnabled(before, state)) return;
    working.current = true;
    try {
      // The 4th digit is checked or saved: the dots fill and the keys wait meanwhile.
      if (before.digits.length === PIN_DIGITS - 1) show({ ...before, digits: before.digits + String(digit), busy: true });
      const next = await typeDigit(before, digit, actions);
      if (!live.current) return;
      show(next);
      if (next.done) done.current();
    } finally {
      working.current = false;
    }
  }

  function erase() {
    if (working.current || forgot) return;
    show(deleteDigit(current.current));
  }

  async function startForgot() {
    if (forgot || !putio || !controller) return;
    const stop = new AbortController();
    forgotStop.current = stop;
    setForgot({});
    try {
      const result = await forgotPinSignIn({
        request: () => requestDeviceCode(PUTIO_APP_ID),
        poll: pollDeviceCode,
        // The new sign-in is only asked whose account it is, then dropped.
        accountFor: (token) => new PutioClient(token).account(),
        mine: () => putio.account(),
        onCode: (code) => { if (live.current && forgotStop.current === stop) setForgot({ code }); },
        signal: stop.signal,
      });
      if (!live.current || stop.signal.aborted) return;
      // The same account: wrong tries start over (a lock ends), and a new PIN may be set.
      if (result === "same") controller.forgotPinConfirmed();
      show(afterForgot(current.current, result));
    } catch {
      // Cancelled: the pad stays as it was.
    } finally {
      if (live.current && forgotStop.current === stop) {
        forgotStop.current = undefined;
        setForgot(undefined);
      }
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      void press(Number(event.key));
    } else if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      erase();
    } else if (event.key === "Escape" && frame === "page") {
      event.preventDefault();
      onCancel();
    }
  }

  const title = pinTitle(entry);
  const notice = pinNotice(entry, state);
  const keysOn = keysEnabled(entry, state) && !forgot;
  const pad: ReactNode = (
    <div ref={box} className="pin-pad" tabIndex={-1} data-autofocus onKeyDown={onKeyDown}>
      {frame === "page" && <h1 className="pin-title">{title}</h1>}
      <div className="pin-dots" role="img" aria-label={`${entry.digits.length} of ${PIN_DIGITS} digits`}>
        {Array.from({ length: PIN_DIGITS }, (_, i) => <span key={i} className={`pin-dot${i < entry.digits.length ? " pin-dot-filled" : ""}`} />)}
      </div>
      <p className="pin-notice error-text small" aria-live="polite">{notice ?? " "}</p>
      <div className="pin-keys">
        {KEYS.map((d) => <PinKey key={d} digit={d} disabled={!keysOn} onPress={press} />)}
        <span aria-hidden="true" />
        <PinKey digit={0} disabled={!keysOn} onPress={press} />
        <button type="button" className="pin-key pin-key-delete" aria-label="Delete" disabled={!keysOn} onClick={erase}>
          <DeleteGlyph />
        </button>
      </div>
      {forgot ? (
        <div className="pin-forgot" role="status">
          {forgot.code ? (
            <p className="small">
              To set a new PIN, sign in to put.io with the account this app uses: go to{" "}
              <a href="https://put.io/link" target="_blank" rel="noreferrer">put.io/link</a> and enter <strong className="pin-code">{forgot.code}</strong>.
            </p>
          ) : (
            <span className="profile-spinner pin-spinner" aria-hidden="true" />
          )}
          <button type="button" className="pill pill-small" onClick={() => forgotStop.current?.abort()}>Cancel</button>
        </div>
      ) : (
        canForget(entry, state) && putio && (
          <button type="button" className="pin-forgot-button" disabled={entry.busy} onClick={() => void startForgot()}>Forgot PIN?</button>
        )
      )}
      {frame === "page" && <button type="button" className="pill" disabled={entry.busy} onClick={onCancel}>Cancel</button>}
    </div>
  );

  if (frame === "page") return <div className="profiles-page"><main className="pin-page">{pad}</main></div>;
  return (
    <Dialog title={title} onClose={onCancel} busy={entry.busy}>
      {pad}
      <div className="actions pin-dialog-actions">
        <button type="button" className="pill" disabled={entry.busy} onClick={onCancel}>Cancel</button>
      </div>
    </Dialog>
  );
}

function PinKey({ digit, disabled, onPress }: { digit: number; disabled: boolean; onPress: (digit: number) => void }) {
  return <button type="button" className="pin-key" disabled={disabled} onClick={() => onPress(digit)}>{digit}</button>;
}

function DeleteGlyph() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7z" />
      <path d="M12 10l4 4M16 10l-4 4" />
    </svg>
  );
}
