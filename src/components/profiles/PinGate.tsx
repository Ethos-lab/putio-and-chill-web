/** Shows its page outside a Kids profile; inside one, only after the parent PIN (native `KidsPinGate`): Settings and
 * /profiles (Who's watching? and Manage Profiles). Decided when it opens: a profile picked from inside doesn't swap it
 * for the pad. The PIN opens the controller too (`kidsLocked`), so what's done behind the gate (a pick, a delete,
 * sign-out) goes through; leaving Settings and /profiles locks it again (App). Cancel goes back. The pad loads when
 * it's needed. */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useProfiles } from "../../state/profiles";

const noSubscription = () => () => {};
const PinPad = lazy(() => import("./PinPad").then((m) => ({ default: m.PinPad })));

export function PinGate({ children }: { children: ReactNode }) {
  const { controller, kidsAge } = useProfiles();
  const navigate = useNavigate();
  const location = useLocation();
  // Before the profile code is there, a Kids profile applied last counts (it fails closed).
  const [open, setOpen] = useState(() => (controller ? !controller.kidsLocked() : kidsAge === undefined));
  // The lock coming back while it's open (the relock after a pick can arrive late) shows the pad again.
  const locked = useSyncExternalStore(controller?.subscribe ?? noSubscription, () => controller?.kidsLocked() ?? false);
  useEffect(() => { if (locked) setOpen(false); }, [locked]);
  if (open && !locked) return <>{children}</>;
  // Opened straight from the address: nothing to go back to.
  const cancel = () => (location.key === "default" ? navigate("/", { replace: true }) : navigate(-1));
  return (
    <Suspense fallback={<div className="profiles-page" />}>
      <PinPad purpose="check" frame="page" onDone={() => setOpen(true)} onCancel={cancel} />
    </Suspense>
  );
}
