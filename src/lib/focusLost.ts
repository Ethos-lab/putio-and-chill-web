/** Keyboard focus went nowhere: nothing, the page body, or an element no longer on the page has it. */
export function focusLost(active: { isConnected: boolean } | null, body: unknown): boolean {
  return active === null || active === body || !active.isConnected;
}
