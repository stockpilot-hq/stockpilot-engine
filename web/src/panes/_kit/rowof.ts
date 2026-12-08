// The stock a list draws, made from the shared stock list's row (every screen's rows come from here, so one stock reads the same everywhere).
import { listChange, type StockListRow } from "@stockpilot/contract";
import { verdictOf } from "./stockbits";
import type { StockView } from "./types";

/** One stock on a list. A stock with no call, or "No view yet", has no verdict and no strength: no chip. */
export function rowOf(s: StockListRow): StockView {
  return {
    id: s.symbol,
    name: s.name,
    symbol: s.symbol,
    isin: s.isin,
    sector: s.sector ?? "",
    exchange: "NSE",
    verdict: verdictOf(s.verdict),
    strength: s.chance == null ? null : Math.round(s.chance * 100),
    price: s.price,
    prev: s.prev_close,
    priceOn: s.price_on,
    delivery: s.delivery_pct,
    change: listChange(s),
    model: s.model_view ?? null,
    rank: s.rank,
    levels: { up_at: s.up_at, down_at: s.down_at },
  };
}

/** A stock the screen holds no price for (watched under a name we saved): no price, no call. */
export const bareView = (id: string, name: string): StockView => ({
  id,
  name,
  symbol: id,
  sector: "",
  exchange: "NSE",
  verdict: null,
  strength: null,
  price: null,
  prev: null,
  priceOn: null,
  delivery: null,
  change: null,
  rank: null,
});
