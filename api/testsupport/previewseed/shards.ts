// The invented stock shard screens (`stock-NN`) of one demo run (each stock's identity) and the every-stock bundle (its price and
// latest call), written to the screen store the way the Jobs write them. Held stocks on Holdings, Today and the stock pane read these.
import {
  BUNDLE_SCREEN,
  type BundleStock,
  type EveryStockBundle,
  RUN_POINTER_KEY,
  type StockShardEntry,
  type StockShardScreen,
  screenKey,
  stockScreenName,
} from "@stockpilot/contract";

export const DEMO_RUN = "demo";

export type ShardStock = {
  symbol: string;
  name: string;
  isin: string;
  close: number;
  prev_close: number | null;
  /** The latest call, or null for a stock with no view. */
  call: { verdict: string; chance: number } | null;
  /** The pane's other sections (chart, call, numbers, ...), for the seed's own companies; absent for the invented padding stocks. */
  sections?: Omit<StockShardEntry, "head">;
};

/** The store writes of one run: every shard screen that holds a stock, the bundle, then the run pointer. */
export function shardWrites(stocks: ShardStock[], day: string): [key: string, body: string][] {
  const shards = new Map<string, Record<string, StockShardEntry>>();
  const lines: Record<string, BundleStock> = {};
  for (const s of stocks) {
    const name = stockScreenName(s.symbol);
    const entry: StockShardEntry = {
      ...s.sections,
      head: { symbol: s.symbol, name: s.name, isin: s.isin, exchange: "NSE" },
    };
    shards.set(name, { ...shards.get(name), [s.symbol]: entry });
    lines[s.symbol] = {
      close: s.close,
      prev_close: s.prev_close,
      delivery_pct: null,
      price_on: day,
      verdict: (s.call?.verdict as BundleStock["verdict"]) ?? null,
      chance: s.call?.chance ?? null,
      call_on: s.call ? day : null,
    };
  }
  const writes: [string, string][] = [...shards].map(([name, entries]) => {
    const screen: StockShardScreen = {
      key: name,
      as_of: day,
      hash: "0".repeat(8),
      body: { version: 1, stocks: entries },
    };
    return [screenKey(DEMO_RUN, name), JSON.stringify(screen)];
  });
  const bundle: EveryStockBundle = {
    key: BUNDLE_SCREEN,
    as_of: day,
    hash: "0".repeat(8),
    body: { version: 1, stocks: lines },
  };
  return [
    ...writes,
    [screenKey(DEMO_RUN, BUNDLE_SCREEN), JSON.stringify(bundle)],
    [RUN_POINTER_KEY, JSON.stringify({ run: DEMO_RUN })],
  ];
}
