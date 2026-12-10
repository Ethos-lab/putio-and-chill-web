import { useState, type FormEvent } from "react";
import { Dialog } from "../files/Dialog";
import { TIME_ENTRY_HINT, timeEntrySeconds } from "../../lib/player/timeEntry";

/** Go to Time: a typed time, then a seek (past the end: 1 s before it). */
export function GoToTime({ duration, onGo, onClose }: { duration: number; onGo: (seconds: number) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const seconds = timeEntrySeconds(text);
    if (seconds === undefined) { setInvalid(true); return; }
    onGo(Number.isFinite(duration) && duration > 0 ? Math.min(seconds, Math.max(0, duration - 1)) : seconds);
  };
  return (
    <Dialog title="Go to Time" onClose={onClose}>
      <form className="stack-small" onSubmit={submit}>
        <input className="text-field tabular" data-autofocus aria-label="Time" placeholder="1:05:30" value={text}
          aria-invalid={invalid} aria-describedby={invalid ? "go-to-time-hint" : undefined} autoComplete="off" spellCheck={false}
          onChange={(e) => { setText(e.target.value); setInvalid(false); }} />
        {invalid && <p id="go-to-time-hint" className="error-text small" role="alert">{TIME_ENTRY_HINT}</p>}
        <div className="actions">
          <button type="submit" className="pill pill-primary">Go</button>
          <button type="button" className="pill" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}
