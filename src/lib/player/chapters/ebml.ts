// ebml.ts
/** Just enough EBML (Matroska's encoding) to find chapters: element headers, unsigned ints, UTF-8 strings. */
export interface EbmlElement { id: number; headerStart: number; dataStart: number; size: number | undefined; end: number | undefined }

const vintLength = (first: number) => Math.clz32(first) - 23; // 0x80 → 1 … 0x01 → 8

export function readHeader(b: Uint8Array, at: number): EbmlElement | undefined {
  const first = b[at];
  if (first === undefined || first === 0) return undefined;
  const idLength = vintLength(first);
  if (idLength > 4 || at + idLength > b.length) return undefined;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + b[at + i];
  const sizeAt = at + idLength;
  const sizeFirst = b[sizeAt];
  if (sizeFirst === undefined || sizeFirst === 0) return undefined;
  const sizeLength = vintLength(sizeFirst);
  if (sizeAt + sizeLength > b.length) return undefined;
  const mask = 0xff >> sizeLength;
  let value = sizeFirst & mask;
  let allOnes = value === mask;
  for (let i = 1; i < sizeLength; i++) {
    const byte = b[sizeAt + i];
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  const size = allOnes || !Number.isSafeInteger(value) ? undefined : value;
  const dataStart = sizeAt + sizeLength;
  return { id, headerStart: at, dataStart, size, end: size === undefined ? undefined : dataStart + size };
}

/** The elements in [start, end) of `b`, stopping at a header cut off by the buffer or an unknown size (yielded). */
export function* children(b: Uint8Array, start: number, end: number): Generator<EbmlElement> {
  let at = start;
  while (at < end) {
    const el = readHeader(b, at);
    if (!el) return;
    if (el.end !== undefined && el.end > end) { yield { ...el, end, size: end - el.dataStart }; return; }
    yield el;
    if (el.end === undefined) return;
    at = el.end;
  }
}

export function readUint(b: Uint8Array, start: number, size: number): number {
  let v = 0;
  for (let i = 0; i < Math.min(size, 8) && start + i < b.length; i++) v = v * 256 + b[start + i];
  return v;
}

const decoder = new TextDecoder();
export const readUtf8 = (b: Uint8Array, start: number, size: number) => decoder.decode(b.subarray(start, start + size)).replace(/\0+$/, "");
