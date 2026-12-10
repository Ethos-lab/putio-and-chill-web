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

/** How long the first use waits for the worker to control this page before it gives up. */
export const MEDIA_AUTH_CONTROL_TIMEOUT_MS = 10_000;

/** Registers /media-auth-sw.js (scope "/") once and posts the rule; again every 20 s until the returned stop. Rejects
 * (with the rule cleared and nothing reposted) when the worker doesn't control the page within 10 s. */
export async function holdMediaAuth(rule: MediaAuthRule): Promise<{ stop: () => void; repost: () => Promise<void> }> {
  // Set once the hold gives up or stops, so a post still on its way never lands after the clear.
  let ended = false;
  const post = async () => {
    const w = await worker();
    if (!ended) w.postMessage({ type: "media-auth:set", prefix: rule.prefix, name: rule.name, value: rule.value, until: Date.now() + LIFE_MS, local: rule.local });
  };
  const end = () => {
    ended = true;
    worker().then((w) => w.postMessage({ type: "media-auth:clear", prefix: rule.prefix })).catch(() => {});
  };
  const container = navigator.serviceWorker;
  let onControl: (() => void) | undefined;
  const controlled = new Promise<void>((resolve) => {
    if (container.controller) return resolve();
    onControl = () => resolve();
    container.addEventListener("controllerchange", onControl, { once: true });
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error("The media-auth service worker didn't take control of this page.")), MEDIA_AUTH_CONTROL_TIMEOUT_MS);
  });
  // Until the worker controls this page, its fetch handler doesn't see the video's requests. Only the very first
  // use waits: the worker claims open pages when it starts and again on each rule.
  const ready = (async () => { await post(); await controlled; })();
  ready.catch(() => {}); // when the deadline wins, a later failure here has nobody to tell
  try {
    await Promise.race([ready, deadline]);
  } catch (error) {
    end();
    throw error;
  } finally {
    clearTimeout(timeout);
    if (onControl) container.removeEventListener("controllerchange", onControl);
  }
  const timer = setInterval(() => { post().catch(() => {}); }, REPOST_MS);
  return {
    repost: post,
    stop: () => {
      clearInterval(timer);
      end();
    },
  };
}
