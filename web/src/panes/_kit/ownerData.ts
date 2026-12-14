// The one read of the owner-data call (ADR 0020): the watchlist, holdings, hidden stocks and money left. Every screen and the star store
// read it through the same query, so they make one request between them.
import { OWNER_DATA_PATH, OwnerData } from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { fetchPane } from "../../panekit/fetchPane";
import { ownerDataKey } from "../../panekit/keys";

export const readOwnerData = async (): Promise<OwnerData> =>
  OwnerData.parse((await fetchPane<unknown>(OWNER_DATA_PATH)).data);

export const useOwnerData = () =>
  useQuery({
    queryKey: ownerDataKey,
    queryFn: readOwnerData,
    retry: 1,
    retryDelay: 300,
    // The parts of one screen open mount a moment apart and share the one answer (5 s, not a freshness window); a write refreshes it by invalidating.
    staleTime: 5_000,
  });
