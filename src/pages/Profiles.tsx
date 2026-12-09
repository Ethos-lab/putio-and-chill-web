/** /profiles: Who's watching? opened from the top bar's avatar (or Settings → Profiles → Manage Profiles, with
 * ?manage=1). Close, or a pick, goes back to where it was opened from. */
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { WhoIsWatching } from "../components/profiles/WhoIsWatching";

export function Profiles() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  // Opened straight from the address: nothing to go back to.
  const back = () => (location.key === "default" ? navigate("/", { replace: true }) : navigate(-1));
  return <WhoIsWatching managing={params.get("manage") === "1"} onDone={back} onClose={back} />;
}
