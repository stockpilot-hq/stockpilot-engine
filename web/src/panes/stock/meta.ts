import { redirect } from "@tanstack/react-router";
import type { PaneMeta } from "../../areas";
import { isPhone } from "../_kit/urlstock";

/** The symbol a wider screen is sent to the Watchlist tab with, or "" where the stock opens full screen (a phone, or none named). */
export function wideScreenSymbol(search: string, phone: boolean): string {
  const symbol = new URLSearchParams(search).get("s")?.trim() ?? "";
  return phone ? "" : symbol;
}

export const meta: PaneMeta = {
  id: "stock",
  path: "/stock",
  titleKey: "stock.title",
  // Beside the list a stock is a pane, not a page: the route sends a wider screen into the tab before anything of the page loads
  // or renders (the page's own code, its chunk and its requests are never spent on a stock that is then shown again).
  beforeLoad: () => {
    const s = wideScreenSymbol(window.location.search, isPhone());
    if (s) throw redirect({ to: "/watchlist", search: { s } as never, replace: true });
  },
};
