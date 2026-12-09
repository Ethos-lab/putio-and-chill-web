/** Paths over decoded JSON (port of the native JSONPicker): `data.movies[].torrents[]` steps into keys and flattens
 * lists; `name[0]` takes an element; `parent.title` reads the enclosing item. */

/** One result in a JSON answer, with the item it came from (`parent.` reaches it). */
export interface JSONItem {
  value: unknown;
  parent?: JSONItem;
}

const segments = (path: string) => path.split(".").filter((s) => s !== "");

/** The results at `path`. Without a path, the answer itself is the list (or the one result). */
export function pickItems(root: unknown, path: string | undefined): JSONItem[] {
  const top: JSONItem = { value: root };
  if (!path) return Array.isArray(root) ? root.map((value) => ({ value, parent: top })) : [top];
  let current = [top];
  for (const segment of segments(path)) {
    const flatten = segment.endsWith("[]");
    const key = flatten ? segment.slice(0, -2) : segment;
    current = current.flatMap((item): JSONItem[] => {
      const value = key === "" ? item.value : child(item.value, key);
      if (value === undefined) return [];
      if (flatten) return Array.isArray(value) ? value.map((v) => ({ value: v, parent: item })) : [];
      return [{ value, parent: item.parent }];
    });
  }
  return current;
}

/** The value at `path`, from `item`. */
export function pickValue(item: JSONItem, path: string): unknown {
  let current: JSONItem | undefined = item;
  let value: unknown = item.value;
  for (const segment of segments(path)) {
    if (segment === "parent") {
      current = current?.parent;
      value = current?.value;
      continue;
    }
    if (value === undefined) return undefined;
    value = child(value, segment);
    current = value === undefined ? undefined : { value, parent: current };
  }
  return value === null ? undefined : value;
}

export function pickString(item: JSONItem, path: string): string | undefined {
  const value = pickValue(item, path);
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return undefined;
}

/** A whole number from a number (cut at the point) or a text of digits; not from a boolean. */
export function pickNumber(item: JSONItem, path: string): number | undefined {
  const value = pickValue(item, path);
  if (typeof value === "number") return Number.isFinite(value) ? Math.trunc(value) : undefined;
  if (typeof value === "string" && /^[+-]?\d+$/.test(value.trim())) return Number(value.trim());
  return undefined;
}

/** `key`, `key[2]` or `[2]`; nothing for null. */
function child(value: unknown, segment: string): unknown {
  let key = segment;
  let index: number | undefined;
  const open = key.lastIndexOf("[");
  if (key.endsWith("]") && open >= 0) {
    const inside = key.slice(open + 1, -1);
    index = /^[+-]?\d+$/.test(inside) ? Number(inside) : undefined;
    key = key.slice(0, open);
  }
  let found: unknown = value;
  if (key !== "") {
    found = typeof value === "object" && value !== null && !Array.isArray(value) && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
  }
  if (index !== undefined) {
    if (!Array.isArray(found) || index < 0 || index >= found.length) return undefined;
    found = found[index];
  }
  return found === null ? undefined : found;
}
