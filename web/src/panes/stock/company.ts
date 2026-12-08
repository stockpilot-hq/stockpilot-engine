import type { StockEntry } from "@stockpilot/contract";

/** Whether an ISIN is a company's share: master data gives NSE's equities an `INE` ISIN, and a fund, ETF or bond another prefix (`INF`, ...).
 *  The one rule of "is this a company", shared by the sections it hides and the line that says why a stock has no forecast. No ISIN yet counts
 *  as a company, so nothing disappears by accident. */
export const isCompanyShare = (isin: string | null | undefined): boolean =>
  !isin || isin.toUpperCase().startsWith("INE");

/** Whether the stock page shows the sections that are about a company (results, promoters, valuation, growth). An ETF is not one: those sections are
 *  left out whole, title and all, never drawn empty. The ISIN decides, so an ETF with too little price history to have facts is left out as well;
 *  facts that say `etf` leave it out too. */
export const isCompany = (e: StockEntry | undefined): boolean =>
  isCompanyShare(e?.head?.isin) && e?.facts?.kind !== "etf";
