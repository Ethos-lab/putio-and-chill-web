import { isClearedPin, type KidsPinRecord } from "../profiles/profileFile";
import { fromBase64, toBase64 } from "../profiles/profileJSON";
import { keys, readJSON, writeJSON } from "../storage";

/** The parent PIN: only a salted PBKDF2 hash is kept, in the main profile's file. A parental lock, not security. */
export const PIN_DIGITS = 4;
export const PIN_ROUNDS = 100_000;
export const PIN_SALT_BYTES = 16;
export const PIN_HASH_BYTES = 32;

export const isValidPin = (pin: string): boolean => /^[0-9]{4}$/.test(pin);

async function derive(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: PIN_ROUNDS },
    key,
    PIN_HASH_BYTES * 8,
  );
  return new Uint8Array(bits);
}

/** A new PIN record (fresh random salt unless given); undefined for anything but 4 digits. */
export async function makePin(pin: string, now: number, salt?: Uint8Array): Promise<KidsPinRecord | undefined> {
  if (!isValidPin(pin)) return undefined;
  const useSalt = salt ?? crypto.getRandomValues(new Uint8Array(PIN_SALT_BYTES));
  const hash = await derive(pin, useSalt);
  return { salt: toBase64(useSalt), hash: toBase64(hash), at: now };
}

/** False for a missing, cleared or odd-sized record and for invalid digits; compares every byte. */
export async function pinMatches(record: KidsPinRecord | undefined, pin: string): Promise<boolean> {
  if (!record || isClearedPin(record) || !isValidPin(pin)) return false;
  const salt = fromBase64(record.salt);
  const hash = fromBase64(record.hash);
  if (!salt || !hash || salt.length !== PIN_SALT_BYTES || hash.length !== PIN_HASH_BYTES) return false;
  const candidate = await derive(pin, salt);
  let diff = 0;
  for (let i = 0; i < PIN_HASH_BYTES; i++) diff |= candidate[i]! ^ hash[i]!;
  return diff === 0;
}

/** Wrong PINs on this device: five in a row and the pad refuses for a minute. */
export interface PinAttempts { wrongInARow: number; lockedUntil?: number }
export const MAX_WRONG = 5;
export const LOCKOUT_MS = 60_000;

/** ms left of the lock; undefined when none, or when it ends further ahead than LOCKOUT_MS (clock moved back). */
export function lockedFor(a: PinAttempts, now: number): number | undefined {
  if (a.lockedUntil === undefined) return undefined;
  const left = a.lockedUntil - now;
  return left > 0 && left <= LOCKOUT_MS ? left : undefined;
}

export function recordAttempt(a: PinAttempts, correct: boolean, now: number): PinAttempts {
  if (correct) return { wrongInARow: 0 };
  if (lockedFor(a, now) !== undefined) return a;
  const wrong = a.wrongInARow + 1;
  return wrong >= MAX_WRONG ? { wrongInARow: 0, lockedUntil: now + LOCKOUT_MS } : { wrongInARow: wrong };
}

export function loadAttempts(): PinAttempts {
  const raw = readJSON<Partial<PinAttempts> | null>(keys.kidsPinAttempts, null);
  if (!raw || typeof raw.wrongInARow !== "number" || !Number.isFinite(raw.wrongInARow)) return { wrongInARow: 0 };
  return typeof raw.lockedUntil === "number" && Number.isFinite(raw.lockedUntil)
    ? { wrongInARow: raw.wrongInARow, lockedUntil: raw.lockedUntil }
    : { wrongInARow: raw.wrongInARow };
}

export function saveAttempts(a: PinAttempts): void {
  writeJSON(keys.kidsPinAttempts, a);
}
