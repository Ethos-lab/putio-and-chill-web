/** What signing out forgets, so another account never sees this one's: the library, the search sources file, the
 * downloads sent from here (as the native TransferMonitor does) and the sources' last errors. Records kept per
 * account (Keep one version's handled transfers) stay: they're already that account's own. */
import { clearLastSourceErrors } from "../api/sources";
import { library } from "./library";
import { clearPendingTransfers } from "./smartGet";
import { clearSourcesFile } from "./sourcesFile";

export function forgetAccount(): void {
  library.clear();
  clearSourcesFile();
  clearPendingTransfers();
  clearLastSourceErrors();
}
