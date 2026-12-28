/** Max size as a bar: any whole GB up to 80 and No limit at the end, locking on to 5, 10, 20, 40 and 80 (the native
 * apps' SizeLimitBar). − and + and the arrow keys go one GB at a time. */
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { lessThan, moreThan, sizeAt, sizeLimitText, sizePosition, SIZE_MARKS } from "../../lib/sizeLimit";

export function SizeLimitRow({ label, value, onChange, disabled }: { label: string; value: number | null; onChange: (value: number | null) => void; disabled?: boolean }) {
  const id = useId();
  // Where the handle is while it's dragged; the size is saved, and the handle settles on it, when it's let go.
  const [dragged, setDragged] = useState<number>();
  const held = useRef(false);
  const place = useRef<number>();
  const shown = dragged === undefined ? value : sizeAt(dragged);

  function set(next: number | null) { if (next !== value) onChange(next); }
  function letGo() {
    held.current = false;
    if (place.current !== undefined) set(sizeAt(place.current));
    place.current = undefined;
    setDragged(undefined);
  }
  function onKey(e: KeyboardEvent) {
    const next = { ArrowRight: () => moreThan(value), ArrowUp: () => moreThan(value), ArrowLeft: () => lessThan(value), ArrowDown: () => lessThan(value),
      PageUp: () => SIZE_MARKS.find((m) => value !== null && m > value) ?? null, PageDown: () => [...SIZE_MARKS].reverse().find((m) => value === null || m < value) ?? 1,
      Home: () => 1, End: () => null }[e.key];
    if (!next) return;
    e.preventDefault();
    set(next());
  }

  return (
    <div className="settings-item size-limit" aria-disabled={disabled}>
      <label className="strong" htmlFor={id}>{label}</label>
      <span className="size-limit-value">
        <button type="button" className="round-button size-limit-step" aria-label="1 GB less" disabled={disabled || value === 1} onClick={() => set(lessThan(value))}>−</button>
        <output htmlFor={id}>{sizeLimitText(shown)}</output>
        <button type="button" className="round-button size-limit-step" aria-label="1 GB more" disabled={disabled || value === null} onClick={() => set(moreThan(value))}>+</button>
      </span>
      <div className="size-limit-bar">
        <input id={id} type="range" min={0} max={1} step="any" value={dragged ?? sizePosition(value)} disabled={disabled} aria-valuetext={sizeLimitText(shown)}
          onPointerDown={() => { held.current = true; }} onPointerUp={letGo} onPointerCancel={letGo} onBlur={letGo} onKeyDown={onKey}
          onChange={(e) => {
            const at = Number(e.target.value);
            // Moved without a pointer (a screen reader): saved straight away.
            if (!held.current) { set(sizeAt(at)); return; }
            place.current = at;
            setDragged(at);
          }} />
        <div className="size-limit-marks" aria-hidden="true">
          {[...SIZE_MARKS, null].map((mark) => (
            <button key={String(mark)} type="button" tabIndex={-1} disabled={disabled} className={mark === shown ? "size-limit-on" : undefined}
              style={{ left: `${sizePosition(mark) * 100}%` }} onClick={() => set(mark)}>{mark ?? "∞"}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
