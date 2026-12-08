// Pure helpers for stock rows: no data in them.
import type { Verdict } from "./types";

/** The contract's verdict word in the five chip groups the screens draw. Trim sits with Weak. "No view yet" has none. */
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

/** Where each "Open in" link points: the instrument itself, never a search page. */
export function openLinks(st: { symbol: string; exchange: "NSE" | "BSE" }) {
  return {
    kite: `https://kite.zerodha.com/chart/ext/tvc/${st.exchange}/${encodeURIComponent(st.symbol)}/0`,
    screener: `https://www.screener.in/company/${encodeURIComponent(st.symbol)}/`,
  };
}
