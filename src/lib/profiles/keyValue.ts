/** Where small text values are kept: the browser's localStorage, or a map in memory (tests). */
import { readString, writeString } from "../storage";

export interface KeyValue {
  read(key: string): string | null;
  /** null removes the key. */
  write(key: string, value: string | null): void;
}

export const browserKeyValue: KeyValue = { read: readString, write: writeString };

export function memoryKeyValue(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    read: (key) => data.get(key) ?? null,
    write: (key, value) => {
      if (value === null) data.delete(key);
      else data.set(key, value);
    },
  };
}
