// Why a stock has no forecast, in one plain line: the one reason the data gives, shared by the line under the chart and the
// "No view yet" box. Order: not a company share, too little price history, trades too thinly, else that no run has made one yet.
import type { StockEntry } from "@stockpilot/contract";
import { fill } from "../../panekit/freshness";

/** A year of closes is what the forecast needs; a stock with fewer days says how many it has. */
const YEAR_DAYS = 250;
/** A share with a quarter of its last year's days at no volume trades too thinly to forecast. */
const THIN_SHARE = 0.25;

export function noForecastReason(e: StockEntry | undefined, t: (k: string) => string): string {
  const isin = e?.head?.isin;
  if (isin && !isin.toUpperCase().startsWith("INE")) return t("stock.nv.share"); // a fund or bond, not a company's share
  const volume = e?.chart?.v ?? [];
  if (volume.length > 0 && volume.length < YEAR_DAYS)
    return fill(t("stock.nv.days"), { n: String(volume.length) });
  const lastYear = volume.slice(-YEAR_DAYS);
  if (lastYear.length > 0 && lastYear.filter((v) => v === 0).length / lastYear.length >= THIN_SHARE)
    return t("stock.nv.thin");
  return t("stock.d.noCall");
}
