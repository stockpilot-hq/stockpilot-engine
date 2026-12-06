// A list row's price now: the prices overlay's when it is of the row's price day or later, else the screen's own (ADR 0023).
import type { PricesOverlay } from "@stockpilot/contract";
import { priceNow } from "../../panekit/overlay";
import type { StockView } from "./types";

export function withPricesNow(rows: StockView[], overlay: PricesOverlay | null | undefined) {
  if (!overlay) return rows;
  return rows.map((s) => {
    if (s.price === null || s.priceOn === null) return s;
    const now = priceNow(
      { as_of: s.priceOn, close: s.price, prev_close: s.prev },
      s.symbol,
      overlay,
    );
    return now.close === s.price && now.prev_close === s.prev && now.as_of === s.priceOn
      ? s
      : { ...s, price: now.close, prev: now.prev_close, priceOn: now.as_of };
  });
}
