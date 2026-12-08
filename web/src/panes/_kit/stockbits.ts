// Pure helpers for stock rows: no data in them.
import type { Verdict } from "./types";

/** The contract's verdict word in the chip groups the screens draw. Trim (the portfolio rule: a held stock is too big a part) is its own
 *  word, apart from the call's Weak. "No view yet" has none. */
export function verdictOf(verdict: string | null | undefined): Verdict | null {
  switch (verdict) {
    case "Sell":
      return "sell";
    case "Trim":
      return "trim";
    case "Weak":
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

/** Where each "Open in" link points: the instrument itself, never a search page. */
export function openLinks(st: { symbol: string; exchange: "NSE" | "BSE" }) {
  return {
    kite: `https://kite.zerodha.com/chart/ext/tvc/${st.exchange}/${encodeURIComponent(st.symbol)}/0`,
    screener: `https://www.screener.in/company/${encodeURIComponent(st.symbol)}/`,
  };
}

/** The words key of a call chip. A Hold call reads "Hold" only on a stock we hold; on any other it reads "No action". */
export const verdictKey = (v: Verdict, held: boolean) =>
  `stock.verdict.${v}${held && v === "keep" ? ".held" : ""}`;
