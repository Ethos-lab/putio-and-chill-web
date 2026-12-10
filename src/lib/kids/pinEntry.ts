/** The 4-digit PIN pad's state (port of native `PinEntryModel`): checking the PIN (`check`), making one (`create`,
 * asked twice), or changing it (`change`: the current one, then a new one twice). Pure: the pad component holds it and
 * runs the checks through `PinActions`. The digits typed are only held here until they're checked or set; never
 * logged. */
import type { KidsPinState, PinCheck } from "../profiles/controller";
import { PIN_DIGITS } from "./kidsPin";

export type PinPurpose = "check" | "create" | "change";
export type PinStage = { kind: "current" } | { kind: "new" } | { kind: "again"; first: string };

export interface PinEntry {
  purpose: PinPurpose;
  stage: PinStage;
  digits: string;
  message?: string;
  /** Seconds left of the lock after too many wrong tries (keys off meanwhile). */
  lockedSeconds?: number;
  busy: boolean;
  done: boolean;
}

export interface PinActions {
  check(pin: string): Promise<PinCheck>;
  set(pin: string): Promise<boolean>;
  /** What went wrong saving (the profiles' problem), if anything. */
  problem(): string | undefined;
}

export const WRONG_PIN = "Wrong PIN. Try again.";
export const PINS_DIFFER = "The PINs didn't match. Try again.";
export const NO_PIN_YET = "No PIN is set yet. Make one in Putio & Chill on an iPhone, iPad or Mac.";
export const PIN_NOT_SAVED = "Couldn't save the PIN. Try again.";
/** "Forgot PIN?" on the web only explains: the reset happens in the native app, whose Forgot PIN? asks for the put.io
 * password. (A browser signed in to put.io would let a child approve a put.io/link code here.) */
export const FORGOT_PIN_HELP =
  "To reset the PIN, open Putio & Chill on an iPhone, iPad or Mac, go to Settings → Change PIN and choose Forgot PIN? there. The new PIN works here too once it syncs.";

export const lockedText = (seconds: number): string => `Too many tries. Try again in ${seconds} seconds.`;

/** `lockedSeconds`: a lock already running when the pad opens. */
export function startPin(purpose: PinPurpose, lockedSeconds?: number): PinEntry {
  const entry: PinEntry = { purpose, stage: purpose === "create" ? { kind: "new" } : { kind: "current" }, digits: "", busy: false, done: false };
  return tickLock(entry, lockedSeconds);
}

export function pinTitle(e: PinEntry): string {
  switch (e.stage.kind) {
    case "current": return "Enter PIN";
    case "new": return e.purpose === "change" ? "Enter a new PIN" : "Create a PIN";
    case "again": return "Enter it again";
  }
}

/** The current PIN is asked but none is set (a Kids profile made on another device, or by an older build): no digits
 * are a way through; one made elsewhere arrives with the next read of put.io. */
export const needsPinFirst = (e: PinEntry, state: KidsPinState): boolean => e.stage.kind === "current" && state === "notSet";

/** What shows under the dots: the wait or what went wrong, then why the keys are off. */
export function pinNotice(e: PinEntry, state: KidsPinState): string | undefined {
  if (e.lockedSeconds !== undefined) return lockedText(e.lockedSeconds);
  return e.message ?? (needsPinFirst(e, state) ? NO_PIN_YET : undefined);
}

/** The digit keys take a PIN: not while waiting, saving, or with no PIN to check against. */
export const keysEnabled = (e: PinEntry, state: KidsPinState): boolean =>
  e.lockedSeconds === undefined && !e.busy && !e.done && !needsPinFirst(e, state);

/** "Forgot PIN?" while the current PIN is asked (also during a lock): it explains where to reset it. Not when no PIN
 * is set: the apps show Change PIN (and so Forgot PIN?) only once one exists, so only the "No PIN is set yet" notice
 * shows. */
export const canForget = (e: PinEntry, state: KidsPinState): boolean => e.stage.kind === "current" && state !== "notSet";

/** The lock's seconds left, as read again each second; undefined: it's over (or there's none). */
export function tickLock(e: PinEntry, seconds: number | undefined): PinEntry {
  if (seconds !== undefined) return { ...e, lockedSeconds: seconds, message: lockedText(seconds) };
  if (e.lockedSeconds === undefined) return e;
  const { lockedSeconds: _gone, message: _message, ...rest } = e;
  return rest;
}

/** Adds a digit; the 4th submits (check, or new → again, or again → set / mismatch). Anything else is ignored. */
export async function typeDigit(e: PinEntry, digit: number, actions: PinActions): Promise<PinEntry> {
  if (!Number.isInteger(digit) || digit < 0 || digit > 9) return e;
  if (e.busy || e.done || e.lockedSeconds !== undefined || e.digits.length >= PIN_DIGITS) return e;
  const digits = e.digits + String(digit);
  const typed: PinEntry = { ...e, digits };
  delete typed.message;
  if (digits.length < PIN_DIGITS) return typed;
  const next: PinEntry = { ...typed, digits: "" };
  switch (e.stage.kind) {
    case "current": {
      const result = await actions.check(digits);
      switch (result.kind) {
        case "correct":
          return e.purpose === "change" ? { ...next, stage: { kind: "new" } } : { ...next, done: true };
        case "locked":
          return tickLock(next, result.seconds);
        case "wrong":
        case "noPin":
          // Nothing to check against is never a way through.
          return { ...next, message: WRONG_PIN };
      }
      break;
    }
    case "new":
      return { ...next, stage: { kind: "again", first: digits } };
    case "again": {
      if (digits !== e.stage.first) return { ...next, stage: { kind: "new" }, message: PINS_DIFFER };
      const saved = await actions.set(digits);
      // Either way the first entry isn't kept.
      if (!saved) return { ...next, stage: { kind: "new" }, message: actions.problem() ?? PIN_NOT_SAVED };
      return { ...next, stage: { kind: "new" }, done: true };
    }
  }
  return next;
}

export function deleteDigit(e: PinEntry): PinEntry {
  if (e.busy || e.digits === "") return e;
  return { ...e, digits: e.digits.slice(0, -1) };
}
