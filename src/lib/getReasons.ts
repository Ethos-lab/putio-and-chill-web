/** Why Smart Get sent nothing, in words every screen can show (port of the iPhone app's SmartPicker.leftovers and
 * NoMatchReason.message), and readable messages for errors from put.io and the sources. */
import { PutioError } from "../api/putio";
import type { Release } from "../api/sources/types";
import { isDiscImage } from "./releaseSafety";
import type { SmartGetRule } from "./settings";

export type NoMatchReason =
  | { kind: "sourcesDidNotAnswer"; names: string[] }
  | { kind: "nothingFound"; failed: string[] }
  | { kind: "noneUsable"; found: number; dead: number; tooBig: number; discImage: number; fake: number; camera?: number; failed: string[] };

type NoneUsable = Extract<NoMatchReason, { kind: "noneUsable" }>;

/** Counts why releases were left out. `found` includes the `hiddenFake` releases the search set aside. A release
 * counts once: a disc image first, then a cinema recording (never sent), then no seeders, then too big. */
export function explain(releases: Release[], rule: SmartGetRule, hiddenFake: number): Omit<NoneUsable, "kind" | "failed"> {
  const cap = rule.maxSizeGB !== null ? rule.maxSizeGB * 1_000_000_000 : undefined;
  const counts: Omit<NoneUsable, "kind" | "failed"> = { found: releases.length + hiddenFake, dead: 0, tooBig: 0, discImage: 0, fake: hiddenFake };
  for (const r of releases) {
    if (isDiscImage(r.name)) counts.discImage += 1;
    else if (r.parsed.source === "CAM") counts.camera = (counts.camera ?? 0) + 1;
    else if ((r.seeders ?? 0) <= 0) counts.dead += 1;
    else if (cap !== undefined && r.sizeBytes !== undefined && r.sizeBytes > cap) counts.tooBig += 1;
  }
  return counts;
}

const plural = (n: number, one: string, many: string) => (n === 0 ? undefined : n === 1 ? `1 ${one}` : `${n} ${many}`);

/** "a", "a and b", "a, b and c". */
function list(names: string[]): string | undefined {
  if (!names.length) return undefined;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The sentence for a reason. `what` is "S02E05", "Season 2", or the title. `limitGB` names the Smart Get size limit;
 * `seasonChecked` (an episode whose season was searched too) adds that the pack was no better. */
export function reasonMessage(reason: NoMatchReason, what: string, options: { limitGB?: number | null; seasonChecked?: boolean } = {}): string {
  let text: string;
  switch (reason.kind) {
    case "sourcesDidNotAnswer":
      text = `No sources answered (${reason.names.join(", ")}). Check your connection or VPN.`;
      break;
    case "nothingFound": {
      const silent = list(reason.failed);
      text = silent ? `Nothing found for ${what}, and ${silent} didn't answer. Check your connection or VPN, then try again.` : `No source has ${what}.`;
      break;
    }
    case "noneUsable": {
      const limit = options.limitGB ? `${options.limitGB} GB` : "size";
      const why = [
        plural(reason.camera ?? 0, "is a cinema recording", "are cinema recordings"),
        plural(reason.dead, "has no seeders", "have no seeders"),
        plural(reason.tooBig, `is over your ${limit} limit`, `are over your ${limit} limit`),
        plural(reason.discImage, "is a disc image put.io can't stream", "are disc images put.io can't stream"),
        plural(reason.fake, "looks fake", "look fake"),
      ].filter((x): x is string => x !== undefined);
      const versions = reason.found === 1 ? "1 version" : `${reason.found} versions`;
      text = why.length ? `Found ${versions} of ${what}, but none can be used: ${why.join(", ")}.` : `Found ${versions} of ${what}, but none can be used.`;
      const silent = list(reason.failed);
      if (silent) text += ` ${silent} didn't answer.`;
      break;
    }
  }
  return options.seasonChecked ? `${text} No usable season pack either.` : text;
}

/** A status code or "http(…)" is for developers, not for the screen. */
const technical = (message: string) => /\bhttps?\b|\bput\.io\s+\d{3}\b|^\s*\d{3}\s*$|\b[45]\d\d\b\s*$/i.test(message);

/** A readable message for any error from put.io or a source; never contains "http(" or a bare status code. */
export function userMessage(error: unknown): string {
  if (error instanceof PutioError) {
    if (error.message && !technical(error.message)) return error.message;
    const s = error.status;
    if (s === 401) return "put.io signed you out. Sign in again.";
    if (s === 403) return "put.io refused this. Check your plan and space.";
    if (s === 404) return "put.io couldn't find that.";
    if (s === 429) return "put.io is busy. Try again in a minute.";
    if (s >= 500) return "put.io is having trouble. Try again later.";
    return "put.io didn't take it. Try again.";
  }
  if (error instanceof TypeError) return "Couldn't reach put.io. Check your connection.";
  if (error instanceof Error && error.message && !technical(error.message)) return error.message;
  return "Something went wrong. Try again.";
}
