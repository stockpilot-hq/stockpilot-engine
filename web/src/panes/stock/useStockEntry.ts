// The stock's entry: its shard's slow content (read through the cache key every section's <Pane> uses: one request for all of them) joined
// with its line of the every-stock bundle, the one source of its price, call word and chance (ADR 0029).
import {
  BUNDLE_SCREEN,
  type BundleStock,
  CALLS_OVERLAY,
  type CallOverlay,
  CallsOverlay,
  joinStock,
  type StockEntry,
  stockScreenName,
} from "@stockpilot/contract";
import { type PaneFetcher, type Reading, useOverlay, useScreen } from "../../panekit";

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

/** The stock's call recomputed during the day, from the one calls overlay every pane shares, kept fresh; undefined until read, null when the
 *  overlay is not written or holds none for the stock. */
export function useFreshCall(symbol: string): CallOverlay | null | undefined {
  const calls = useOverlay(CALLS_OVERLAY, CallsOverlay);
  return calls === undefined ? undefined : (calls?.calls[symbol] ?? null);
}

/** The entry with the recomputed call laid over its own: the overlay wins only when it is of a later day than the shard's call, so the
 *  morning run's call is the later word from the next close on. */
export function withFreshCall(
  entry: StockEntry | undefined,
  fresh: CallOverlay | null | undefined,
): StockEntry | undefined {
  if (!entry || !fresh || (entry.call && fresh.as_of <= entry.call.as_of)) return entry;
  return { ...entry, call: fresh };
}

/** The stock's line of the every-stock bundle: the one read of it every pane and list row shares. */
export const useBundleLine = (symbol: string): Reading<BundleStock | null> =>
  useScreen(BUNDLE_SCREEN, { select: (b) => b.body.stocks[symbol] ?? null }); // null, not undefined: a stock with no line is read, not loading

export function useStockEntry(symbol: string): StockEntry | undefined {
  const shard = useScreen(stockScreenName(symbol), { fetcher: emptyShard }).data?.body.stocks[
    symbol
  ];
  return withFreshCall(joinStock(shard, useBundleLine(symbol).data), useFreshCall(symbol));
}
