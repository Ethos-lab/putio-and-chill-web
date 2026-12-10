import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { syncNow } from "../../lib/imdbSync";
import { problemText } from "../../lib/watchHistory/store";
import { useWatched } from "../../lib/watchHistory/useWatched";
import { lastSyncedText, ratedText, watchedText } from "../../lib/watchHistory/watched";
import { Row } from "./Controls";

/** Settings → IMDb: what the history knows, when it was read, and Sync Now (native's IMDb section). */
export function IMDbHistoryRows({ link }: { link: string }) {
  const w = useWatched();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(Date.now());
  // "5 min ago" moves on while the page is open.
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);
  return (
    <>
      {w.problem && <div className="settings-item muted small" role="note">{problemText[w.problem]}</div>}
      <Row label="Watched"><span className="muted">{watchedText(w.stats)}</span></Row>
      {w.stats.rated > 0 && <Row label="Rated"><span className="muted">{ratedText(w.stats)}</span></Row>}
      <Row label="Last synced"><span className="muted">{lastSyncedText({ loading: w.loading, loadedAt: w.loadedAt, failed: w.failed }, now)}</span></Row>
      <Row label="Sync Now">
        <button type="button" className="pill pill-small" disabled={w.loading} onClick={() => void syncNow(link, queryClient).catch(() => {})}>Sync Now</button>
      </Row>
    </>
  );
}
