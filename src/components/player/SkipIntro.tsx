/** Skip Intro (and, after an automatic skip, "Intro skipped" for 3 s). Shown even when the controls have faded. */
export function SkipIntro({ state, bottom, onSkip }: { state: "offer" | "skipped"; bottom: number; onSkip: () => void }) {
  if (state === "skipped") return <div className="pill pill-small skip-intro" role="status" style={{ bottom }}>Intro skipped</div>;
  return <button type="button" className="pill skip-intro" style={{ bottom }} onClick={(e) => { e.stopPropagation(); onSkip(); }}>Skip Intro</button>;
}
