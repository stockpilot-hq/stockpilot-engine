// Small figures the stock pane draws: the year's move behind the sentence under the chart, and where a price sits on the 52-week bar.
import type { Ohlc } from "../../charts/series";

const DAY_MS = 86_400_000;
const FULL_YEAR_DAYS = 360;
const days = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / DAY_MS;

export type YearView = {
  /** Percent change of the last close on the close a year earlier (or on the first day, when the history is shorter). */
  change: number;
  /** The first day, when the history is under a year; null otherwise. */
  since: string | null;
  high: number;
  highOn: string;
  /** Percent the last close sits under the high; 0 at the high. */
  belowHigh: number;
};

/** The last year of the bars: how the price moved and how far it is from the year's high. Null with under two bars. */
export function yearView(bars: Ohlc[]): YearView | null {
  const first = bars[0];
  const last = bars[bars.length - 1];
  if (!first || !last || bars.length < 2) return null;
  const inYear = bars.filter((b) => days(b.time, last.time) <= 365);
  const full = days(first.time, last.time) >= FULL_YEAR_DAYS;
  const base = full ? (inYear[0] ?? first) : first;
  const top = inYear.reduce((a, b) => (b.high > a.high ? b : a));
  return {
    change: (last.close / base.close - 1) * 100,
    since: full ? null : base.time,
    high: top.high,
    highOn: top.time,
    belowHigh: Math.max(0, (1 - last.close / top.high) * 100),
  };
}

/** Where a price sits between the 52-week low and high, 0 to 100 (50 when they are the same). */
export function rangePosition(low: number, high: number, price: number): number {
  if (high <= low) return 50;
  return Math.min(100, Math.max(0, ((price - low) / (high - low)) * 100));
}
