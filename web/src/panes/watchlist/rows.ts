// Turns the shared stock list and the owner's watchlist into the rows the list page draws. Pure, so it is tested without a screen.
import { listChange, type OwnerData, type StockListRow, stockOf } from "@stockpilot/contract";
import type { StockView, Verdict } from "../_kit/types";

type Watched = OwnerData["watch"][number];

/** The call's verdict in the list page's five groups. Trim sits with Weak (both read "Trim" on screen). */
export function verdictOf(verdict: string | null | undefined): Verdict | null {
  switch (verdict) {
    case "Sell":
      return "sell";
    case "Weak":
    case "Trim":
      return "weak";
    case "Buy":
      return "buy";
    case "Hold":
      return "keep";
    case "Watch":
      return "watch";
    default:
      return null;
  }
}

/** One stock on the list. A stock with no call, or "No view yet", has no verdict and no strength: no chip, no meter. */
export function rowOf(s: StockListRow): StockView {
  return {
    id: s.symbol,
    name: s.name,
    symbol: s.symbol,
    sector: s.sector ?? "",
    exchange: "NSE",
    verdict: verdictOf(s.verdict),
    strength: s.chance == null ? null : Math.round(s.chance * 100),
    price: s.price,
    prev: s.prev_close,
    priceOn: s.price_on,
    delivery: s.delivery_pct,
    spark: s.spark,
    change: listChange(s),
    rank: s.rank,
  };
}

/** A watched stock the screen holds no price for: shown by the name we saved, with no price, no verdict and no meter. */
const bare = (w: Watched): StockView => ({
  id: w.id,
  name: w.name ?? w.id,
  symbol: w.id,
  sector: "",
  exchange: "NSE",
  verdict: null,
  strength: null,
  price: null,
  prev: null,
  priceOn: null,
  delivery: null,
  spark: [],
  change: null,
  rank: null,
});

/** The watched stocks, best momentum rank first; a stock with no rank after them, newest added first (the sort is stable). `added` is
 *  the day each was added to the watchlist, by row id. */
export function watchedRows(list: readonly StockListRow[], owner: OwnerData) {
  const added = new Map<string, string>();
  const rows = owner.watch
    .filter((w) => w.kind === "stock")
    .map((w) => {
      const s = stockOf(list, { symbol: w.id, isin: w.isin });
      const row = s ? rowOf(s) : bare(w);
      added.set(row.id, w.added_at.slice(0, 10));
      return row;
    })
    .sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
  return { rows, added };
}

export const fundRows = (owner: OwnerData) =>
  owner.watch.filter((w) => w.kind === "fund").map((w) => ({ id: w.id, name: w.name ?? w.id }));
