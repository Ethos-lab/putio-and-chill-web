import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { PutioTransfer } from "../api/putio";
import { makeRoomToRetry } from "../components/MakeRoom";
import { retryDownloads, withRevived } from "../lib/retryDownloads";
import { pendingTransfers } from "../lib/smartGet";
import { accountKey } from "../lib/transfers";
import { useToast } from "./hooks";
import { useKids } from "./kids";
import { useSession } from "./session";

/** Retry and Retry All: tries failed downloads again (asking about space once, for all that need it) and says how it
 * went. `busy` has the ones being tried. */
export function useRetryDownloads() {
  const { putio, putioToken } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  // Downloads are the account's: never from a Kids profile.
  const kids = useKids().active;
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  async function retry(items: PutioTransfer[]) {
    if (!putio || kids || busy.size || !items.length) return;
    setBusy(new Set(items.map((t) => t.id)));
    try {
      const { message, revived } = await retryDownloads(putio, items, (short, run) => makeRoomToRetry(putio, short.map((transfer) => {
        const p = pendingTransfers().find((x) => x.transferID === transfer.id);
        return { transfer, target: p ?? { title: transfer.name ?? "This download", kind: "movie", tmdbID: 0 } };
      }), run));
      if (revived.length) {
        const queryKey = ["transfers", accountKey(putioToken)];
        // A read under way would bring the old errors back.
        await client.cancelQueries({ queryKey });
        client.setQueryData<PutioTransfer[]>(queryKey, (live) => withRevived(live ?? [], revived));
      }
      // Making room changed the free space.
      void client.invalidateQueries({ queryKey: ["account"] });
      toast(message);
    } finally {
      setBusy(new Set());
    }
  }
  return { busy, retry };
}
