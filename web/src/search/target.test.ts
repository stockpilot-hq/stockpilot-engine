// Where a search result opens: in the pane of the tab the reader is on, else on the stock page.
import { describe, expect, it } from "vitest";
import { searchTarget } from "./target";

describe("searchTarget", () => {
  it.each(["/today", "/watchlist", "/ideas"])(
    "keeps the %s tab and selects the stock in its pane",
    (tab) => {
      expect(searchTarget(tab, ["stock", "TCS"])).toEqual({ to: tab, search: { s: "TCS" } });
    },
  );
  it("opens the stock page from a tab with no stock list", () => {
    expect(searchTarget("/market", ["stock", "TCS"])).toEqual({
      to: "/stock",
      search: { s: "TCS" },
    });
  });
  it("opens an ETF the same way as a stock", () => {
    expect(searchTarget("/ideas", ["etf", "NIFTYBEES"])).toEqual({
      to: "/ideas",
      search: { s: "NIFTYBEES" },
    });
  });
  it("sends a fund to the Funds screen whatever the tab", () => {
    expect(searchTarget("/today", ["fund", "135762"])).toEqual({
      to: "/funds",
      search: { f: "135762" },
    });
  });
});
