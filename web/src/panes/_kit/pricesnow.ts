// A list row's price now: the prices overlay's when it is of the row's price day or later, else the screen's own (ADR 0023). A live
// quote also marks the row whose price has crossed a level that changes our view (ticket 450).
import type { BundleStock, PricesOverlay } from "@stockpilot/contract";
import { crossing, type Price, priceNow } from "../../panekit";
import { verdictOf } from "./stockbits";
import type { StockView } from "./types";

/** A list row's price, call word and chance from the every-stock bundle, joined by stock id: the stock pane reads the same line, so the two say
 *  one thing (ADR 0029). A row the bundle has no line for keeps the screen's own, and so does a word the portfolio rule has set (Trim). */
export function withBundle(rows: StockView[], lines: Record<string, BundleStock> | undefined) {
  if (!lines) return rows;
  return rows.map((s) => {
    const line = lines[s.symbol];
    if (!line || s.noCall) return s;
    return {
      ...s,
      price: line.close,
      prev: line.prev_close,
      priceOn: line.price_on,
      delivery: line.delivery_pct,
      ...(s.verdict === "trim"
        ? {}
        : {
            verdict: verdictOf(line.verdict),
            strength: line.chance == null ? null : Math.round(line.chance * 100),
          }),
    };
  });
}

export function withPricesNow(rows: StockView[], overlay: PricesOverlay | null | undefined) {
  if (!overlay) return rows;
  return rows.map((s) => {
    if (s.price === null || s.priceOn === null) return s;
    const screenPrice: Price = { as_of: s.priceOn, close: s.price, prev_close: s.prev };
    const now = priceNow(screenPrice, s.symbol, overlay);
    if (now.close === s.price && now.prev_close === s.prev && now.as_of === s.priceOn && !now.at)
      return s;
    return {
      ...s,
      price: now.close,
      prev: now.prev_close,
      priceOn: now.as_of,
      ...(now.at ? { priceAt: now.at } : {}),
      crossing: crossing(now, s.levels),
    };
  });
}

/** What the page says about its prices: the newest live quote's time, and the newest close among rows that have no live quote. */
export function priceNote(rows: readonly StockView[]) {
  const max = (xs: string[]) =>
    xs.reduce<string | null>((m, x) => (m === null || x > m ? x : m), null);
  return {
    liveAt: max(rows.flatMap((s) => (s.priceAt ? [s.priceAt] : []))),
    closeOn: max(
      rows.flatMap((s) => (s.price !== null && s.priceOn && !s.priceAt ? [s.priceOn] : [])),
    ),
  };
}
