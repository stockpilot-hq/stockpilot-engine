// Turns the watchlist answer into the rows the shared list page draws. Pure, so it is tested without a screen.
import type { CallView, WatchlistResponse } from "@stockpilot/contract";
import type { StockView, Verdict } from "../_kit/types";

/** The call's verdict in the list page's five groups. Trim sits with Weak (both read "Trim" on screen). */
export function verdictOf(call: Pick<CallView, "verdict"> | null): Verdict {
  switch (call?.verdict) {
    case "Sell":
      return "sell";
    case "Weak":
    case "Trim":
      return "weak";
    case "Buy":
      return "buy";
    case "Hold":
      return "keep";
    default:
      return "watch";
  }
}

/** One stock on the list. A stock with no call, or "No view yet", is shown as Watch with an empty meter. */
export function rowOf(i: WatchlistResponse["items"][number]): StockView {
  const call = i.call;
  return {
    id: i.id,
    name: i.name ?? i.id,
    symbol: i.id,
    sector: i.sector ?? "",
    exchange: call?.exchange ?? "NSE",
    verdict: verdictOf(call),
    strength: call?.chance == null ? 0 : Math.round(call.chance * 100),
    price: i.price,
    prev: i.prev_close,
    priceOn: i.price_on,
    delivery: i.delivery_pct,
    spark: i.spark,
    change: call?.change ?? null,
    rank: i.rank,
  };
}

export const stockRows = (d: WatchlistResponse): StockView[] =>
  d.items.filter((i) => i.kind === "stock").map(rowOf);
export const fundRows = (d: WatchlistResponse) =>
  d.items.filter((i) => i.kind === "fund").map((i) => ({ id: i.id, name: i.name ?? i.id }));

/** The day a stock was added and how far its price has moved since (percent), from the close on that day. The move is
 * null when we hold no price for that day or none now: the screen then shows the date alone. */
export function addedLine(i: WatchlistResponse["items"][number]): {
  day: string;
  move: number | null;
} {
  const move =
    i.price != null && i.added_close != null && i.added_close > 0
      ? (i.price / i.added_close - 1) * 100
      : null;
  return { day: i.added_at.slice(0, 10), move };
}
