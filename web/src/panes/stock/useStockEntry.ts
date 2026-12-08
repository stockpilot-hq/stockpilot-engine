// The stock's entry in its shard screen, read through the cache key every section's <Pane> uses: one request for all of them.
import {
  CallOverlay,
  callOverlayName,
  type StockEntry,
  stockScreenName,
} from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PaneFetcher } from "../../panekit/fetchPane";
import { useOverlay } from "../../panekit/overlay";
import { readScreenKept } from "../../panekit/readScreen";

/** A shard no stock hashes into is never stored (its screen answers 404): it is an empty shard, so its stocks are unknown, not failed. */
export const emptyShard: PaneFetcher = async (url, init) => {
  const res = await fetch(url, init);
  if (res.status !== 404 || !url.startsWith("/api/screen/")) return res;
  const key = url.slice(url.lastIndexOf("/") + 1);
  return Response.json({
    key,
    as_of: "1970-01-01",
    hash: "0".repeat(8),
    body: { version: 1, stocks: {} },
  });
};

/** The call recomputed during the day, kept fresh; undefined until read, null when none is written. */
export const useFreshCall = (symbol: string) => useOverlay(callOverlayName(symbol), CallOverlay);

/** The entry with the recomputed call laid over its own: the overlay wins only when it is of a later day than the shard's call, so the
 *  morning run's call is the later word from the next close on. */
export function withFreshCall(
  entry: StockEntry | undefined,
  fresh: CallOverlay | null | undefined,
): StockEntry | undefined {
  if (!entry || !fresh || (entry.call && fresh.as_of <= entry.call.as_of)) return entry;
  return { ...entry, call: fresh };
}

export function useStockEntry(symbol: string): StockEntry | undefined {
  const name = stockScreenName(symbol);
  const qc = useQueryClient();
  const entry = useQuery({
    queryKey: ["pane", "screen", name],
    queryFn: async () => ({ etag: null, data: await readScreenKept(qc, name, emptyShard) }),
    retry: false,
  }).data?.data.body.stocks[symbol];
  return withFreshCall(entry, useFreshCall(symbol));
}
