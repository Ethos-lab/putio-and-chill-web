// Putio & Chill: adds a WebDAV server's sign-in to the video requests the page asked for (a <video> can't send
// headers). Rules live in memory only, for a few hours; nothing is cached or logged. Everything else passes untouched.
const LIFE_MS = 6 * 3_600_000;
/** prefix → { origin, path, value, until, local } */
const rules = new Map();

/** Drops every expired rule, whichever server it's for. */
function sweep() {
  const now = Date.now();
  for (const [prefix, r] of rules) if (r.until <= now) rules.delete(prefix);
}

/** An http(s) address ending in "/", with no user, query or fragment: { origin, path }, or undefined. */
function parsePrefix(prefix) {
  if (typeof prefix !== "string" || !prefix.endsWith("/")) return undefined;
  let u;
  try { u = new URL(prefix); } catch { return undefined; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  if (u.username || u.password || u.search || u.hash || !u.pathname.endsWith("/")) return undefined;
  return { origin: u.origin, path: u.pathname };
}

self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil?.(self.clients.claim()); });
self.addEventListener("message", (event) => {
  sweep();
  const d = event.data;
  if (!d || typeof d !== "object" || typeof d.prefix !== "string") return;
  if (d.type === "media-auth:set" && d.name === "Authorization" && typeof d.value === "string" && Number.isFinite(d.until)) {
    const at = parsePrefix(d.prefix);
    if (!at) return;
    const until = Math.min(d.until, Date.now() + LIFE_MS);
    if (until <= Date.now()) return;
    rules.set(d.prefix, { ...at, value: d.value, until, local: d.local === true });
    // A page loaded before the worker started (or by a hard reload) isn't controlled yet; take it now.
    event.waitUntil?.(self.clients.claim());
  } else if (d.type === "media-auth:clear") {
    rules.delete(d.prefix);
  }
});
self.addEventListener("fetch", (event) => {
  sweep();
  const request = event.request;
  // Video reads only. The page's own reads sign themselves (subtitles, chapters) or carry a body (PROPFIND listings):
  // they pass untouched, with every option they were sent with.
  if (request.method !== "GET" && request.method !== "HEAD") return;
  if (request.headers.has("Authorization")) return;
  let url;
  try { url = new URL(request.url); } catch { return; }
  let rule;
  for (const r of rules.values()) {
    if (r.origin !== url.origin || !url.pathname.startsWith(r.path)) continue;
    if (!rule || r.path.length > rule.path.length) rule = r; // the longest prefix wins
  }
  if (!rule) return;
  const headers = new Headers(request.headers);
  headers.set("Authorization", rule.value);
  const init = { method: request.method, headers, mode: "cors", credentials: "omit", redirect: "follow", signal: request.signal };
  // Chromium's Local Network Access: a home-network server is reached from this secure page only when asked for.
  if (rule.local) init.targetAddressSpace = "local";
  event.respondWith(fetch(request.url, init));
});
