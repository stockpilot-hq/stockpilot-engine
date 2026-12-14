// The stock's entry in its shard screen, read through the cache key every section's <Pane> uses: one request for all of them.
import {
  CallOverlay,
  callOverlayName,
  type StockEntry,
  stockScreenName,
} from "@stockpilot/contract";
import { useOverlay } from "../../panekit/overlay";
import { useScreen } from "../../panekit/screenReading";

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
  const entry = useScreen(stockScreenName(symbol)).data?.body.stocks[symbol];
  return withFreshCall(entry, useFreshCall(symbol));
}
