import { describe, expect, it } from "vitest";
import { type BundleStock, EveryStockBundle, joinStock } from "./bundle";
import type { StockShardEntry } from "./screens";

const row: BundleStock = {
  close: 101,
  prev_close: 99,
  delivery_pct: 40,
  price_on: "2026-12-04",
  verdict: "Buy",
  chance: 0.6,
  call_on: "2026-12-04",
};
const shard: StockShardEntry = {
  head: { symbol: "TCS", name: "TCS Ltd", isin: "INE1", exchange: "NSE" },
  call: {
    symbol: "TCS",
    horizon_days: 63,
    months: 36,
    low: 90,
    likely: 100,
    high: 120,
    could_rise_to: 120,
    sell_at_once_at: 90,
    up_at: null,
    down_at: null,
    base_rate: 0.5,
    base_cases: 40,
    limited: false,
    sentences: [{ key: "k", en: "e", bn: "b" }],
  },
};

describe("the every-stock bundle", () => {
  it("joins a stock's shard with its line by the one stock id", () => {
    const joined = joinStock(shard, row);
    expect(joined?.head).toMatchObject({
      symbol: "TCS",
      close: 101,
      prev_close: 99,
      as_of: "2026-12-04",
    });
    expect(joined?.call).toMatchObject({
      verdict: "Buy",
      chance: 0.6,
      as_of: "2026-12-04",
      low: 90,
    });
  });

  it("shows no call when the bundle's line has none, and no head or call without a line", () => {
    expect(
      joinStock(shard, { ...row, verdict: null, chance: null, call_on: null })?.call,
    ).toBeUndefined();
    const bare = joinStock(shard, undefined);
    expect(bare?.head).toBeUndefined();
    expect(bare?.call).toBeUndefined();
    expect(joinStock(undefined, row)).toBeUndefined();
  });

  it("is a screen the client checks", () => {
    const screen = {
      key: "bundle",
      as_of: "2026-12-04",
      hash: "abcdef012345",
      body: { version: 1, stocks: { TCS: row } },
    };
    expect(EveryStockBundle.safeParse(screen).success).toBe(true);
    expect(EveryStockBundle.safeParse({ ...screen, key: "stock-01" }).success).toBe(false);
  });
});
