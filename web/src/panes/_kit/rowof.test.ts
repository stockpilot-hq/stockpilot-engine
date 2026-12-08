// The stock a list row draws: one call word everywhere a stock appears (#541), and a bare row that is the same row with nothing known.
import type { StockListRow } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { bareView, rowOf } from "./rowof";

const stock = (over: Partial<StockListRow> = {}): StockListRow => ({
  symbol: "AAA",
  isin: "INE000A00001",
  name: "AAA Mills",
  sector: "Textiles",
  price: 100,
  prev_close: 99,
  price_on: "2026-12-03",
  delivery_pct: 40,
  spark: [],
  rank: 3,
  verdict: "Hold",
  chance: 0.5,
  stop_at: 80,
  call_on: "2026-12-03",
  ...over,
});

it("wears the call's own word, or the portfolio rule's word when one acts on the stock", () => {
  expect(rowOf(stock()).verdict).toBe("keep");
  expect(rowOf(stock(), { word: "Trim" }).verdict).toBe("trim");
  expect(rowOf(stock(), { word: "Sell" }).verdict).toBe("sell");
  expect(rowOf(stock({ verdict: "No view yet" })).verdict).toBeNull();
});

it("is the bare row with what the screen knows laid over it", () => {
  const bare = bareView("AAA", "AAA Mills");
  expect(bare).toMatchObject({
    id: "AAA",
    symbol: "AAA",
    name: "AAA Mills",
    verdict: null,
    price: null,
  });
  expect(rowOf(stock())).toMatchObject({
    id: "AAA",
    symbol: "AAA",
    exchange: "NSE",
    price: 100,
    strength: 50,
  });
});
