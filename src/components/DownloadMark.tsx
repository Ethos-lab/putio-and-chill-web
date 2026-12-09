import { markText, type MarkState } from "../lib/transfers";
import { AlertCircleIcon, CheckCircleIcon, ClockIcon } from "./Icons";

/** Where something is with put.io (as the iPhone app's DownloadMark): in it (green check), downloading (clock,
 * "42% · 5.1 MB/s" with `withText`), or failed (red exclamation). `label` replaces the spoken text (a season whose
 * episodes download on their own). */
export function DownloadMark({ state, withText = false, size = 15, label }: { state: MarkState | undefined; withText?: boolean; size?: number; label?: string }) {
  if (!state) return null;
  if (state.kind === "ready") {
    return <span className="download-mark mark-ready" role="img" aria-label="In put.io"><CheckCircleIcon size={size} /></span>;
  }
  if (state.kind === "failed") {
    return <span className="download-mark mark-failed" role="img" aria-label="Didn't download"><AlertCircleIcon size={size} /></span>;
  }
  const text = markText(state);
  return (
    <span className="download-mark mark-downloading" role="img" aria-label={label ?? `Downloading, ${text}`}>
      <ClockIcon size={size} />{withText && <span aria-hidden="true">{text}</span>}
    </span>
  );
}
