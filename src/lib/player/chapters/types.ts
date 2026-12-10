/** What the chapter readers share. Kept apart from the parsers so the cache can import it for free. */
export interface FileChapter { name: string; start: number; end?: number }
/** A file that isn't what its name says, or whose layout can't hold chapters: the answer never changes. */
export class BadFile extends Error {}
export const MAX_CHAPTERS = 256, MAX_NAME_CHARS = 200;
/** A walk ran out of its box budget before it found out whether chapters exist. Unlike BadFile it isn't a final answer
 * about the file, so nothing is cached. */
export class OutOfSteps extends Error {}
