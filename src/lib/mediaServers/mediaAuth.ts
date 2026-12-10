/** The page's side of public/media-auth-sw.js: a <video src> can't send a WebDAV server's sign-in, so a small service
 * worker adds it to the requests under the server's address. Loaded lazily, only when such a video plays. The rule
 * goes to the worker by message only; it is never logged, cached or put in a URL. */
import type { MediaAuthRule } from "./types";

const LIFE_MS = 6 * 3_600_000;
const REPOST_MS = 20_000;

export const mediaAuthSupported = () => typeof navigator !== "undefined" && "serviceWorker" in navigator && window.isSecureContext;

let registration: Promise<ServiceWorkerRegistration> | undefined;
async function worker(): Promise<ServiceWorker> {
  registration ??= navigator.serviceWorker.register("/media-auth-sw.js", { scope: "/" }).catch((error: unknown) => {
    registration = undefined; // a failed registration is tried again on the next play
    throw error;
  });
  const reg = await registration;
  const sw = reg.active ?? reg.waiting ?? reg.installing;
  if (sw?.state === "activated") return sw;
  return (await navigator.serviceWorker.ready).active!;
}

/** Registers /media-auth-sw.js (scope "/") once and posts the rule; again every 20 s until the returned stop. */
export async function holdMediaAuth(rule: MediaAuthRule): Promise<{ stop: () => void; repost: () => Promise<void> }> {
  const post = async () => (await worker()).postMessage({ type: "media-auth:set", prefix: rule.prefix, name: rule.name, value: rule.value, until: Date.now() + LIFE_MS });
  const controlled = new Promise<void>((resolve) => {
    if (navigator.serviceWorker.controller) resolve();
    else navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
  });
  await post();
  // Until the worker controls this page, its fetch handler doesn't see the video's requests. Only the very first
  // use waits: the worker claims open pages when it starts and again on each rule.
  await controlled;
  const timer = setInterval(() => { post().catch(() => {}); }, REPOST_MS);
  return {
    repost: post,
    stop: () => {
      clearInterval(timer);
      worker().then((w) => w.postMessage({ type: "media-auth:clear", prefix: rule.prefix })).catch(() => {});
    },
  };
}
