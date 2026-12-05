// The one read of the owner-data call (ADR 0020): the watchlist, holdings, hidden stocks and money left. Every screen and the star store
// read it through the same query, so they make one request between them.
import { OWNER_DATA_PATH, OwnerData } from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { fetchPane } from "../../panekit/fetchPane";

export const OWNER_KEY = ["owner-data"] as const;

export const readOwnerData = async (): Promise<OwnerData> =>
  OwnerData.parse((await fetchPane<unknown>(OWNER_DATA_PATH)).data);

export const useOwnerData = () =>
  useQuery({
    queryKey: OWNER_KEY,
    queryFn: readOwnerData,
    retry: 1,
    retryDelay: 300,
    // Several parts of a screen ask at once and share the one answer; a write refreshes it by invalidating.
    staleTime: 15_000,
  });
