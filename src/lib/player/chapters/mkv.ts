// mkv.ts
import { children, readHeader, readUint, readUtf8, type EbmlElement } from "./ebml";
import type { RangeRead } from "./rangeReader";
import { BadFile, MAX_CHAPTERS, MAX_NAME_CHARS, type FileChapter } from "./types";

export { BadFile, type FileChapter };
export const MKV_HEAD_BYTES = 65_536, MAX_CHAPTERS_BYTES = 1_048_576;

const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Chapters: 0x1043a770, Cluster: 0x1f43b675, EditionEntry: 0x45b9, EditionFlagHidden: 0x45bd, EditionFlagDefault: 0x45db,
  EditionFlagOrdered: 0x45dd, ChapterAtom: 0xb6, ChapterTimeStart: 0x91, ChapterTimeEnd: 0x92, ChapterFlagHidden: 0x98,
  ChapterFlagEnabled: 0x4598, ChapterDisplay: 0x80, ChapString: 0x85,
} as const;

const within = (b: Uint8Array, el: EbmlElement) => el.end !== undefined && el.end <= b.length;
const flag = (b: Uint8Array, parent: EbmlElement, id: number, fallback: number) => {
  for (const c of children(b, parent.dataStart, parent.end!)) if (c.id === id && c.size !== undefined) return readUint(b, c.dataStart, c.size);
  return fallback;
};

function atom(b: Uint8Array, el: EbmlElement): FileChapter | undefined {
  let start: number | undefined, end: number | undefined, name = "";
  let hidden = 0, enabled = 1;
  for (const c of children(b, el.dataStart, el.end!)) {
    if (c.size === undefined) continue;
    if (c.id === ID.ChapterTimeStart) start = readUint(b, c.dataStart, c.size) / 1e9;
    else if (c.id === ID.ChapterTimeEnd) end = readUint(b, c.dataStart, c.size) / 1e9;
    else if (c.id === ID.ChapterFlagHidden) hidden = readUint(b, c.dataStart, c.size);
    else if (c.id === ID.ChapterFlagEnabled) enabled = readUint(b, c.dataStart, c.size);
    else if (c.id === ID.ChapterDisplay && !name) {
      for (const d of children(b, c.dataStart, c.end!)) if (d.id === ID.ChapString && d.size !== undefined) { name = readUtf8(b, d.dataStart, Math.min(d.size, MAX_NAME_CHARS * 4)).slice(0, MAX_NAME_CHARS); break; }
    }
  }
  if (start === undefined || hidden || !enabled) return undefined;
  return end !== undefined && end > start ? { name, start, end } : { name, start };
}

/** The chapters of a Chapters element's body: the default edition (else the first), not hidden, not ordered; its
 * top-level chapters that aren't hidden or disabled, by start. */
export function parseMkvChapters(b: Uint8Array, start: number, end: number): FileChapter[] {
  const editions = [...children(b, start, end)]
    .filter((e) => e.id === ID.EditionEntry && within(b, e))
    .filter((e) => !flag(b, e, ID.EditionFlagHidden, 0) && !flag(b, e, ID.EditionFlagOrdered, 0));
  const edition = editions.find((e) => flag(b, e, ID.EditionFlagDefault, 0)) ?? editions[0];
  if (!edition) return [];
  const out: FileChapter[] = [];
  for (const c of children(b, edition.dataStart, edition.end!)) {
    if (c.id !== ID.ChapterAtom || !within(b, c)) continue;
    const chapter = atom(b, c);
    if (chapter) out.push(chapter);
    if (out.length >= MAX_CHAPTERS) break;
  }
  return out.sort((x, y) => x.start - y.start);
}

function seekPosition(b: Uint8Array, seekHead: EbmlElement, wanted: number): number | undefined {
  for (const seek of children(b, seekHead.dataStart, seekHead.end!)) {
    if (seek.id !== ID.Seek || !within(b, seek)) continue;
    let id: number | undefined, position: number | undefined;
    for (const c of children(b, seek.dataStart, seek.end!)) {
      if (c.size === undefined) continue;
      if (c.id === ID.SeekID) id = readUint(b, c.dataStart, c.size);
      if (c.id === ID.SeekPosition) position = readUint(b, c.dataStart, c.size);
    }
    if (id === wanted && position !== undefined) return position;
  }
  return undefined;
}

/** Chapters from the first 64 KiB, or from where the SeekHead says they are. Clusters are never scanned. */
export async function mkvChapters(read: RangeRead): Promise<FileChapter[]> {
  const head = await read(0, MKV_HEAD_BYTES);
  const ebml = readHeader(head, 0);
  if (!ebml || ebml.id !== ID.EBML || ebml.end === undefined) throw new BadFile("not Matroska");
  const segment = readHeader(head, ebml.end);
  if (!segment || segment.id !== ID.Segment) throw new BadFile("no Segment");
  let chaptersAt: number | undefined;
  for (const el of children(head, segment.dataStart, segment.end ?? Number.MAX_SAFE_INTEGER)) {
    if (el.id === ID.Cluster) break;
    if (el.id === ID.Chapters && within(head, el)) return parseMkvChapters(head, el.dataStart, el.end!);
    if (el.id === ID.SeekHead && within(head, el)) chaptersAt ??= seekPosition(head, el, ID.Chapters);
  }
  if (chaptersAt === undefined) return [];
  const at = segment.dataStart + chaptersAt;
  const header = readHeader(await read(at, 12), 0);
  if (!header || header.id !== ID.Chapters || header.size === undefined) throw new BadFile("SeekHead points elsewhere");
  if (header.size > MAX_CHAPTERS_BYTES) return [];
  const body = await read(at + header.dataStart, header.size);
  return parseMkvChapters(body, 0, body.length);
}
