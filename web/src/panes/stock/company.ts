import type { StockEntry } from "@stockpilot/contract";

/** Whether the stock page shows the sections that are about a company (results, promoters, valuation, growth). An ETF is not one: those sections are
 *  left out whole, title and all, never drawn empty. A stock whose facts are not built yet counts as a company, so nothing disappears by accident. */
export const isCompany = (e: StockEntry | undefined): boolean => e?.facts?.kind !== "etf";
