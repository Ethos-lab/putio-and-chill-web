// Fails when a search site's name or host is in what ships (dist/ and functions/): search sources come only from
// the user's own search-sources.json. Test fixtures aren't shipped, so they may name sites.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const words = ["apibay", "eztv", "knaben", "torrentgalaxy", "torrents-csv", "tgxtablerow", "accel.li", "chill.institute"];
const roots = ["dist", "functions"];
const root = process.cwd();

function* files(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

const found = [];
for (const dir of roots) {
  for (const path of files(join(root, dir))) {
    const text = readFileSync(path, "latin1").toLowerCase();
    for (const word of words) if (text.includes(word)) found.push(`${relative(root, path)}: ${word}`);
  }
}

if (found.length) {
  console.error(`Search site names in shipped files:\n${found.join("\n")}`);
  process.exit(1);
}
