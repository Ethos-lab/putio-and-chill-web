// Putio & Chill: adds a WebDAV server's sign-in to the video requests the page asked for (a <video> can't send
// headers). Rules live in memory only, for a few hours; nothing is cached or logged. Everything else passes untouched.
const rules = new Map();
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil?.(self.clients.claim()); });
self.addEventListener("message", (event) => {
  const d = event.data;
  if (!d || typeof d !== "object" || typeof d.prefix !== "string") return;
  if (d.type === "media-auth:set" && d.name === "Authorization" && typeof d.value === "string" && typeof d.until === "number") {
    rules.set(d.prefix, { value: d.value, until: d.until });
    // A page loaded before the worker started (or by a hard reload) isn't controlled yet; take it now.
    event.waitUntil?.(self.clients.claim());
  } else if (d.type === "media-auth:clear") {
    rules.delete(d.prefix);
  }
});
self.addEventListener("fetch", (event) => {
  // Video reads only: the page's own listings (PROPFIND, with a body) already carry the header and pass untouched.
  const method = event.request.method;
  if (method !== "GET" && method !== "HEAD") return;
  const url = event.request.url;
  let rule;
  for (const [prefix, r] of rules) {
    if (!url.startsWith(prefix)) continue;
    if (r.until <= Date.now()) { rules.delete(prefix); continue; }
    rule = r;
  }
  if (!rule) return;
  const headers = new Headers(event.request.headers);
  headers.set("Authorization", rule.value);
  event.respondWith(fetch(new Request(url, { method, headers, mode: "cors", credentials: "omit", redirect: "follow", signal: event.request.signal })));
});
