// The profile file's text: the same bytes the native app writes (sorted keys, no whitespace, plain slashes, dates to
// the millisecond, standard base64).

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Keys sorted by UTF-16 code unit at every level, no whitespace, "/" unescaped, undefined values and keys left out. */
export function canonicalJSON(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new RangeError("JSON has no NaN or Infinity.");
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? "null" : canonicalJSON(v))).join(",")}]`;
      const o = value as Record<string, unknown>;
      const parts: string[] = [];
      for (const key of Object.keys(o).sort()) {
        if (!hasOwn(o, key) || o[key] === undefined) continue;
        parts.push(`${JSON.stringify(key)}:${canonicalJSON(o[key])}`);
      }
      return `{${parts.join(",")}}`;
    }
    default:
      throw new TypeError(`Can't write a ${typeof value} to JSON.`);
  }
}

const roundMs = (ms: number) => Math.sign(ms) * Math.round(Math.abs(ms));

/** "2027-01-15T08:00:00.123Z" (ms since 1970, rounded). */
export function fileDate(ms: number): string {
  return new Date(roundMs(ms)).toISOString();
}

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/;

/** Any fraction digits or none, "Z" or ±hh:mm; rounded to the ms; undefined when not that shape. */
export function parseFileDate(text: string): number | undefined {
  const m = DATE_SHAPE.exec(text);
  if (!m) return undefined;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return undefined;
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, 0);
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return undefined;
  let ms = d.getTime();
  const fraction = m[7];
  if (fraction !== undefined) {
    // Decimal-exact: the first three digits, up one when the fourth is 5 or more.
    const head = fraction.padEnd(4, "0");
    ms += Number(head.slice(0, 3)) + (Number(head[3]) >= 5 ? 1 : 0);
  }
  const zone = m[8]!;
  if (zone !== "Z") {
    const [h, min] = [Number(zone.slice(1, 3)), Number(zone.slice(4, 6))];
    if (h > 23 || min > 59) return undefined;
    ms -= (zone[0] === "-" ? -1 : 1) * (h * 60 + min) * 60_000;
  }
  return ms;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const BASE64_SHAPE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** undefined unless standard base64 with padding ("" → empty). */
export function fromBase64(text: string): Uint8Array | undefined {
  if (!BASE64_SHAPE.test(text)) return undefined;
  const binary = atob(text);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
