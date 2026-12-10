/** When a modal's focus is lost: it fell to the page (the focused control went away), or it sits on a control inside
 * that was just disabled (Continue, Save). Focus outside that isn't the page (a dialog opened on top) is left alone. */
export function focusLost(a: { isBody: boolean; inside: boolean; disabled: boolean }): boolean {
  return a.isBody || (a.inside && a.disabled);
}
