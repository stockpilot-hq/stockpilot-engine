// The stock a list draws, made from the shared stock list's row (every screen's rows come from here, so one stock reads the same everywhere).
import { listChange, type StockListRow } from "@stockpilot/contract";
import { verdictOf } from "./stockbits";
import type { StockView } from "./types";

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

/** One stock on a list, the bare row with what the list knows laid over it. The word is the call's own, or `rule`'s where a portfolio rule acts
 * on the stock (`ruleCalls`), so every list says what the stock's pane says. A stock with no call, or "No view yet", has no word and no strength: no chip. */
export function rowOf(s: StockListRow, rule?: { word: string }): StockView {
  return {
    ...bareView(s.symbol, s.name),
    isin: s.isin,
    sector: s.sector ?? "",
    verdict: verdictOf(rule?.word ?? s.verdict),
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
