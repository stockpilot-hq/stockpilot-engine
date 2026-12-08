// The invented stock shard screens (`stock-NN`) of one demo run: each stock's head and its latest calls, written to the
// screen store the way the Jobs write them. Held stocks on Holdings, Today and the stock pane read these.
import {
  RUN_POINTER_KEY,
  type StockEntry,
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
  call: { verdict: string; chance: number; could_rise_to: number; sell_at_once_at: number } | null;
  /** The pane's other sections (chart, call, numbers, ...), for the seed's own companies; absent for the invented padding stocks. */
  sections?: Omit<StockEntry, "head" | "calls">;
};

/** The store writes of one run: every shard screen that holds a stock, then the run pointer. */
export function shardWrites(stocks: ShardStock[], day: string): [key: string, body: string][] {
  const shards = new Map<string, Record<string, StockEntry>>();
  for (const s of stocks) {
    const name = stockScreenName(s.symbol);
    const entry: StockEntry = {
      ...s.sections,
      head: {
        as_of: day,
        symbol: s.symbol,
        name: s.name,
        isin: s.isin,
        exchange: "NSE",
        close: s.close,
        prev_close: s.prev_close,
        delivery_pct: null,
      },
      calls: s.call ? [{ made_on: day, exchange: "NSE", horizon_days: 63, ...s.call }] : [],
    };
    shards.set(name, { ...shards.get(name), [s.symbol]: entry });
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
  return [...writes, [RUN_POINTER_KEY, JSON.stringify({ run: DEMO_RUN })]];
}
