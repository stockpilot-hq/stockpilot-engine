// Where a search result opens. A tab with a stock list keeps the reader there and selects the stock in its pane (`?s=`);
// any other screen opens the stock page, which is the full-screen view on a phone and redirects into a tab on a wider screen.
export const STOCK_TABS = ["/today", "/watchlist", "/ideas"] as const;

export type Target = { to: string; search: { s: string } | { f: string } };

export function searchTarget(pathname: string, [kind, id]: [string, string]): Target {
  if (kind === "fund") return { to: "/funds", search: { f: id } };
  const tab = (STOCK_TABS as readonly string[]).includes(pathname) ? pathname : "/stock";
  return { to: tab, search: { s: id } };
}
