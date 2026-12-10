/** MDBList for the rows and pages: three hours fresh, kept in this browser so rows show at once; nothing without a
 * key, and a refused key isn't asked again. */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { mdbChart, mdbCuratedLists, mdbListItems, mdbPopularLists, MDBListKeyError, type MDBChart, type MDBItem, type MDBList } from "../mdblist";
import type { MediaKind } from "../tmdb";
import { useSettings } from "../../lib/settings";
import { save, saved } from "./queries";

const FRESH_MS = 3 * 60 * 60_000;
export const LIST_PAGE = 60;
const retry = (count: number, error: unknown) => !(error instanceof MDBListKeyError) && count < 1;

export const useHasMDBList = () => Boolean(useSettings().mdblistKey);

export function useMDBChart(chart: MDBChart, kind: MediaKind, enabled = true) {
  const key = useSettings().mdblistKey;
  const storageKey = `pc.lists.mdb.${chart}.${kind}.v1`;
  return useQuery({
    queryKey: ["mdb-chart", chart, kind],
    queryFn: () => mdbChart(key!, chart, kind).then((d) => save(storageKey, d)),
    enabled: enabled && Boolean(key),
    staleTime: FRESH_MS,
    retry,
    ...(key ? saved<MDBItem[]>(storageKey) : {}),
  });
}

export function useMDBLists(enabled = true) {
  const key = useSettings().mdblistKey;
  const storageKey = "pc.lists.mdb.lists.v1";
  return useQuery({
    queryKey: ["mdb-lists"],
    queryFn: async () => save(storageKey, { popular: await mdbPopularLists(key!), curated: await mdbCuratedLists(key!) }),
    enabled: enabled && Boolean(key),
    staleTime: FRESH_MS,
    retry,
    ...(key ? saved<{ popular: MDBList[]; curated: MDBList[] }>(storageKey) : {}),
  });
}

export function useMDBListItems(id: number) {
  const key = useSettings().mdblistKey;
  return useInfiniteQuery({
    queryKey: ["mdb-list", id],
    queryFn: ({ pageParam }) => mdbListItems(key!, id, pageParam, LIST_PAGE),
    initialPageParam: 0,
    // The offset counts MDBList's rows, dropped titles included (native).
    getNextPageParam: (last, _all, lastParam) => (last.hasMore ? lastParam + last.rows : undefined),
    enabled: Boolean(key) && id > 0,
    staleTime: FRESH_MS,
    retry,
  });
}
