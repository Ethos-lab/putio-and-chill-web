/** While the Forgot PIN? explanation shows, the PIN is being reset in an app: put.io is read again (`read`) whenever
 * this tab gets focus or shows, and every 20 seconds meanwhile (a tab left in view never fires either). Returns the
 * function that stops. */
export const FORGOT_READ_EVERY_MS = 20_000;

export function watchForReset(read: () => void, targets: { win?: EventTarget; doc?: EventTarget } = {}): () => void {
  const win = targets.win ?? window;
  const doc = targets.doc ?? document;
  win.addEventListener("focus", read);
  doc.addEventListener("visibilitychange", read);
  const timer = setInterval(read, FORGOT_READ_EVERY_MS);
  return () => {
    win.removeEventListener("focus", read);
    doc.removeEventListener("visibilitychange", read);
    clearInterval(timer);
  };
}
