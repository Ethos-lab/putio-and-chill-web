import { Link } from "react-router-dom";
import { LockIcon } from "./Icons";
import { TopBar } from "./TopBar";

/** What a Kids profile sees in place of a title, a video or a page it may not open (native `KidsUnavailableView`).
 * `bare`: inside a page that already has its bar. */
export function NotAvailable({ bare = false }: { bare?: boolean }) {
  const body = (
    <div className="not-available" role="status">
      <LockIcon size={34} />
      <h1 className="not-available-title">Not available in this profile</h1>
      <Link to="/" className="pill">Back to Home</Link>
    </div>
  );
  if (bare) return body;
  return <div className="page"><TopBar back /><div className="page-body narrow">{body}</div></div>;
}

/** A Kids profile waiting for a title's rating: nothing of the title shows yet. */
export function KidsChecking() {
  return <div className="page"><TopBar back /><div className="page-body narrow"><p className="muted" role="status">Loading…</p></div></div>;
}
