// The stock's entry in its shard screen, read through the cache key every section's <Pane> uses: one request for all of them.
import { type StockEntry, stockScreenName } from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PaneFetcher } from "../../panekit/fetchPane";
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

export function useStockEntry(symbol: string): StockEntry | undefined {
  const name = stockScreenName(symbol);
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["pane", `screen:${name}`],
    queryFn: async () => ({ etag: null, data: await readScreenKept(qc, name, emptyShard) }),
    retry: false,
  }).data?.data.body.stocks[symbol];
}
