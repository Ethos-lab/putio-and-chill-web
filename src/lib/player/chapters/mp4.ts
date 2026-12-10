// mp4.ts
import type { FileChapter } from "./types";
import { MAX_CHAPTERS, MAX_NAME_CHARS, OutOfSteps } from "./types";
import type { RangeRead } from "./rangeReader";

export const MP4_MAX_STEPS = 32, MAX_UDTA_BOXES = 64, MAX_UDTA_BYTES = 1_048_576;
const decoder = new TextDecoder();

interface Box { type: string; start: number; dataStart: number; end: number | undefined }

function boxAt(b: Uint8Array, offset: number): Box | undefined {
  if (b.length < 8) return undefined;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const size32 = v.getUint32(0);
  const type = decoder.decode(b.subarray(4, 8));
  if (size32 === 1) {
    if (b.length < 16) return undefined;
    const size = Number(v.getBigUint64(8));
    if (!Number.isSafeInteger(size) || size < 16) return undefined;
    return { type, start: offset, dataStart: offset + 16, end: offset + size };
  }
  if (size32 === 0) return { type, start: offset, dataStart: offset + 8, end: undefined };
  if (size32 < 8) return undefined;
  return { type, start: offset, dataStart: offset + 8, end: offset + size32 };
}

/** Nero chapters: version, flags, 4 more bytes from version 1, a count, then start (100 ns units), length, title. */
export function parseChpl(b: Uint8Array): FileChapter[] {
  if (b.length < 5) return [];
  let p = 4 + (b[0] >= 1 ? 4 : 0);
  const count = b[p++] ?? 0;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: FileChapter[] = [];
  for (let i = 0; i < Math.min(count, MAX_CHAPTERS) && p + 9 <= b.length; i++) {
    const start = Number(v.getBigUint64(p)) / 1e7;
    const length = b[p + 8];
    out.push({ name: decoder.decode(b.subarray(p + 9, p + 9 + length)).slice(0, MAX_NAME_CHARS), start });
    p += 9 + length;
  }
  return out.sort((x, y) => x.start - y.start);
}

/** moov → udta → chpl, reading 16-byte headers (at most 32 reads) and udta whole (at most 1 MiB, walked through at
 * most 64 boxes). Throws OutOfSteps when a budget ends the search. */
export async function mp4Chapters(read: RangeRead): Promise<FileChapter[]> {
  let steps = 0; // header reads only; the udta body has its own count
  const find = async (type: string, from: number, to: number | undefined): Promise<Box | undefined> => {
    let at = from;
    while ((to === undefined || at < to) && steps < MP4_MAX_STEPS) {
      steps++;
      const box = boxAt(await read(at, 16), at);
      if (!box) return undefined;
      if (box.type === type) return box;
      if (box.end === undefined) return undefined;
      at = box.end;
    }
    if (steps >= MP4_MAX_STEPS && (to === undefined || at < to)) throw new OutOfSteps("too many boxes");
    return undefined;
  };
  const moov = await find("moov", 0, undefined);
  if (!moov?.end) return [];
  const udta = await find("udta", moov.dataStart, moov.end);
  if (!udta?.end || udta.end - udta.dataStart > MAX_UDTA_BYTES) return [];
  const body = await read(udta.dataStart, udta.end - udta.dataStart);
  let at = 0;
  for (let boxes = 0; at + 8 <= body.length; boxes++) {
    if (boxes >= MAX_UDTA_BOXES) throw new OutOfSteps("too many boxes in udta");
    const box = boxAt(body.subarray(at), at);
    if (!box?.end || box.end <= at) return [];
    if (box.type === "chpl") return parseChpl(body.subarray(box.dataStart, box.end));
    at = box.end;
  }
  return [];
}
