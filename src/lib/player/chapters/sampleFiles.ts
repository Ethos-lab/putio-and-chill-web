/** Tiny Matroska and MP4 headers with chapters, for tests and the fake put.io. Sizes use 8-byte VINTs. */
import type { FileChapter } from "./mkv";

const enc = new TextEncoder();
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const idBytes = (id: number) => {
  const n = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  return Uint8Array.from({ length: n }, (_, i) => (id >>> (8 * (n - 1 - i))) & 0xff);
};
const size8 = (n: number) => {
  const b = new Uint8Array(8);
  b[0] = 0x01;
  let v = n;
  for (let i = 7; i >= 1; i--) { b[i] = v % 256; v = Math.floor(v / 256); }
  return b;
};
const UNKNOWN_SIZE = Uint8Array.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
const el = (id: number, ...body: Uint8Array[]) => { const data = concat(...body); return concat(idBytes(id), size8(data.length), data); };
const uint = (id: number, v: number) => { const u = new Uint8Array(8); new DataView(u.buffer).setBigUint64(0, BigInt(v)); return el(id, u); };
const str = (id: number, s: string) => el(id, enc.encode(s));
const ns = (seconds: number) => Math.round(seconds * 1e9);

export interface SampleChapter { name: string; start: number; end?: number; hidden?: boolean }
export interface SampleEdition { chapters: SampleChapter[]; isDefault?: boolean; hidden?: boolean; ordered?: boolean }

const atom = (c: SampleChapter) => el(0xb6,
  uint(0x91, ns(c.start)),
  ...(c.end !== undefined ? [uint(0x92, ns(c.end))] : []),
  ...(c.hidden ? [uint(0x98, 1)] : []),
  el(0x80, str(0x85, c.name)));
const edition = (e: SampleEdition) => el(0x45b9,
  ...(e.hidden ? [uint(0x45bd, 1)] : []),
  ...(e.isDefault ? [uint(0x45db, 1)] : []),
  ...(e.ordered ? [uint(0x45dd, 1)] : []),
  ...e.chapters.map(atom));

export function mkvWithEditions(editions: SampleEdition[], opts: { viaSeekHead?: boolean; padding?: number } = {}): Uint8Array {
  const header = el(0x1a45dfa3, str(0x4282, "matroska"));
  const chapters = el(0x1043a770, ...editions.map(edition));
  const info = el(0x1549a966, uint(0x2ad7b1, 1_000_000));
  const voidEl = el(0xec, new Uint8Array(opts.padding ?? 0));
  let body: Uint8Array;
  if (opts.viaSeekHead) {
    const seekHead = (pos: number) => el(0x114d9b74, el(0x4dbb, el(0x53ab, idBytes(0x1043a770)), uint(0x53ac, pos)));
    const pos = seekHead(0).length + info.length + voidEl.length;
    body = concat(seekHead(pos), info, voidEl, chapters, el(0x1f43b675, new Uint8Array(16)));
  } else {
    body = concat(info, chapters, voidEl, el(0x1f43b675, new Uint8Array(16)));
  }
  // The Segment's size is unknown, as in streamed files.
  return concat(header, idBytes(0x18538067), UNKNOWN_SIZE, body);
}

export const mkvWithChapters = (chapters: SampleChapter[], opts: { viaSeekHead?: boolean; padding?: number } = {}) =>
  mkvWithEditions([{ chapters, isDefault: true }], opts);

const box = (type: string, ...body: Uint8Array[]) => {
  const data = concat(...body);
  const b = new Uint8Array(8);
  new DataView(b.buffer).setUint32(0, data.length + 8);
  b.set(enc.encode(type), 4);
  return concat(b, data);
};

export function mp4WithChapters(chapters: { name: string; start: number }[], opts: { version?: 0 | 1; mdatBytes?: number; largeMdat?: boolean; udtaPadding?: number; leadingBoxes?: number } = {}): Uint8Array {
  const version = opts.version ?? 1;
  const entries = chapters.map((c) => {
    const name = enc.encode(c.name);
    const t = new Uint8Array(9);
    new DataView(t.buffer).setBigUint64(0, BigInt(Math.round(c.start * 1e7)));
    t[8] = name.length;
    return concat(t, name);
  });
  const chpl = box("chpl", Uint8Array.from([version, 0, 0, 0]), version >= 1 ? new Uint8Array(4) : new Uint8Array(0),
    Uint8Array.of(chapters.length), ...entries);
  const moov = box("moov", box("mvhd", new Uint8Array(100)), box("trak", new Uint8Array(64)), box("udta", ...(opts.udtaPadding ? [box("free", new Uint8Array(opts.udtaPadding))] : []), chpl));
  const payload = new Uint8Array(opts.mdatBytes ?? 1024);
  let mdat: Uint8Array;
  if (opts.largeMdat) {
    const h = new Uint8Array(16);
    const v = new DataView(h.buffer);
    v.setUint32(0, 1);
    h.set(enc.encode("mdat"), 4);
    v.setBigUint64(8, BigInt(16 + payload.length));
    mdat = concat(h, payload);
  } else mdat = box("mdat", payload);
  const leading = Array.from({ length: opts.leadingBoxes ?? 0 }, () => box("free"));
  return concat(box("ftyp", enc.encode("isom"), new Uint8Array(8)), ...leading, mdat, moov);
}

export function servingFetch(url: string, bytes: Uint8Array, opts: { ignoreRange?: boolean } = {}) {
  const requests: string[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range") ?? "";
    requests.push(range);
    if (String(input) !== url) return new Response("Not found", { status: 404 });
    const m = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (opts.ignoreRange || !m) return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200 });
    const [a, b] = [Number(m[1]), Math.min(Number(m[2]), bytes.length - 1)];
    return new Response(bytes.slice(a, b + 1) as Uint8Array<ArrayBuffer>, { status: 206, headers: { "content-range": `bytes ${a}-${b}/${bytes.length}` } });
  }) as typeof fetch & { requests: string[] };
  f.requests = requests;
  return f;
}

export type { FileChapter };
