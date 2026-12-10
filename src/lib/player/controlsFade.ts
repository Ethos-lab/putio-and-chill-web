/** When the player's controls fade (native build 60): after 3 s, playing or paused, unless something holds them. */
export const CONTROLS_FADE_MS = 3000;

export interface FadeHolds {
  menuOpen: boolean;
  goToTimeOpen: boolean;
  scrubbing: boolean;
  ended: boolean;
  error: boolean;
  /** Keyboard focus is on a control (the browser's stand-in for a screen reader). */
  focusInside: boolean;
  /** A mouse pointer is over the top, center or bottom bar. */
  pointerOverControls: boolean;
}

export const noHolds: FadeHolds = Object.freeze({
  menuOpen: false,
  goToTimeOpen: false,
  scrubbing: false,
  ended: false,
  error: false,
  focusInside: false,
  pointerOverControls: false,
});

/** Whether the controls may fade now: none of the holds. Paused is not a hold. */
export const mayFade = (h: FadeHolds): boolean => !Object.values(h).some(Boolean);

export type PictureTap = "togglePlay" | "show" | "hide";

/** A click or tap on the picture: a mouse plays or pauses; touch and pen show or hide the controls. */
export function pictureTap(pointerType: string, controlsVisible: boolean): PictureTap {
  if (pointerType === "touch" || pointerType === "pen") return controlsVisible ? "hide" : "show";
  return "togglePlay";
}

/** Whether a focused element counts as keyboard focus: a mouse click also focuses a button, and that shouldn't hold the controls. */
export function isKeyboardFocus(el: { matches(selector: string): boolean }): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** The focus hold after a blur: it only ever clears (when focus leaves the controls); setting it is up to a keyboard focus. */
export const focusHoldAfterBlur = (held: boolean, focusStaysInControls: boolean): boolean => held && focusStaysInControls;
