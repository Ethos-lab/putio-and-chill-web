// Live check of the Latest Movies / Latest Shows sources (npm run check:latest; not part of `npm test`, it uses the
// network). Fetches the first page of each MyMoviz list directly (no proxy), reads it with the app's own parser
// (src/api/lists/mymoviz.ts, bundled here with esbuild) and prints which way of reading matched and how many titles.
// Exits 1 when a page gives fewer than 5 titles, or only the layout-free reading matched: the rows still work then,
// but MyMoviz changed its markup and the parser is worth a look.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../src/api/lists/mymoviz.ts", import.meta.url));
const bundled = await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent" });
const { myMovizPageURL, parseMyMovizPage } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

const MIN_TITLES = 5;
let failed = false;

for (const kind of ["movie", "tv"]) {
  const url = myMovizPageURL(kind, 1, "https://mymoviz.co");
  let line;
  try {
    const response = await fetch(url, { headers: { Accept: "text/html", "Accept-Language": "en", "User-Agent": "Mozilla/5.0" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { strategy, titles } = parseMyMovizPage(await response.text(), kind);
    const problems = [];
    if (titles.length < MIN_TITLES) problems.push(`fewer than ${MIN_TITLES} titles`);
    if (strategy === "generic") problems.push("only the layout-free reading matched: the markup changed");
    if (problems.length) failed = true;
    const sample = titles.slice(0, 3).map((t) => `${t.title}${t.year ? ` (${t.year})` : ""}${t.imdbID ? ` ${t.imdbID}` : ""}`).join("; ");
    line = `${problems.length ? "FAIL" : "ok  "} ${kind.padEnd(5)} ${url}  strategy=${strategy ?? "none"} titles=${titles.length}` +
      `${sample ? `  e.g. ${sample}` : ""}${problems.length ? `  <- ${problems.join("; ")}` : ""}`;
  } catch (error) {
    failed = true;
    line = `FAIL ${kind.padEnd(5)} ${url}  ${error instanceof Error ? error.message : String(error)}`;
  }
  console.log(line);
}

process.exit(failed ? 1 : 0);
