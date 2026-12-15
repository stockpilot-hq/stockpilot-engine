// Why a stock has no forecast, in one plain line: the one reason the data gives, shared by the line under the chart and the
// "No view yet" box. Order: not a company share, too little price history, else that no run has made one yet. A stock traded under the
// liquidity floor says so through the Shown call (`outcome` "too_thin"), from the forecast, not from a guess here.
import type { StockEntry } from "@stockpilot/contract";
import { type T, v } from "../../words";
import { isCompanyShare } from "./company";

/** A year of closes is what the forecast needs; a stock with fewer days says how many it has. */
const YEAR_DAYS = 250;

export function noForecastReason(e: StockEntry | undefined, t: T): string {
  if (!isCompanyShare(e?.head?.isin)) return t("stock.nv.share"); // a fund or bond, not a company's share
  const volume = e?.chart?.v ?? [];
  if (volume.length > 0 && volume.length < YEAR_DAYS)
    return t("stock.nv.days", { n: v.count(volume.length) });
  return t("stock.d.noCall");
}
