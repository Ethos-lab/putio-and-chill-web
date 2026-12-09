/** /profiles: Who's watching? opened from the top bar's avatar (or Settings → Profiles → Manage Profiles, with
 * ?manage=1), behind the parent PIN in a Kids profile (App). Close, or a pick, goes back to where it was opened from;
 * a Kids profile picked goes Home (Settings, behind the PIN, would ask again). */
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { WhoIsWatching } from "../components/profiles/WhoIsWatching";
import { useProfiles } from "../state/profiles";

export function Profiles() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { controller } = useProfiles();
  // Opened straight from the address: nothing to go back to.
  const back = () => (location.key === "default" ? navigate("/", { replace: true }) : navigate(-1));
  const picked = () => (controller?.kidsLocked() ? navigate("/", { replace: true }) : back());
  return <WhoIsWatching managing={params.get("manage") === "1"} onDone={picked} onClose={back} />;
}
