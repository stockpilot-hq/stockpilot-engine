// Pure helpers for stock rows: no data in them.

/** Where each "Open in" link points: the instrument itself, never a search page. */
export function openLinks(st: { symbol: string; exchange: "NSE" | "BSE" }) {
  return {
    kite: `https://kite.zerodha.com/chart/ext/tvc/${st.exchange}/${encodeURIComponent(st.symbol)}/0`,
    screener: `https://www.screener.in/company/${encodeURIComponent(st.symbol)}/`,
  };
}
