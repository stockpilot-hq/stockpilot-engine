// Pure chart maths, ported from v2: no DOM, so it is unit-tested. Dates are "YYYY-MM-DD".
export type Ohlc = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
export type Point = { time: string; value: number };
export type RangeId = "1M" | "3M" | "6M" | "1Y" | "5Y" | "All";
/** DESIGN.md ranges. 5D and 1W were dropped: on daily prices they looked the same. */
export const RANGES: RangeId[] = ["1M", "3M", "6M", "1Y", "5Y", "All"];

const parse = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDays = (s: string, n: number) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isWeekday = (s: string) => parse(s).getUTCDay() % 6 !== 0;

const BACK: Record<string, [number, number]> = {
  "1M": [0, 1],
  "3M": [0, 3],
  "6M": [0, 6],
  "1Y": [1, 0],
  "5Y": [5, 0],
};
/** First chart date shown for a range, never before the listing. */
export function rangeStart(range: RangeId, dates: string[]): string {
  const first = dates[0] ?? "";
  const last = dates[dates.length - 1];
  const back = BACK[range];
  if (!last || !back) return first;
  const d = parse(last);
  d.setUTCFullYear(d.getUTCFullYear() - back[0]);
  d.setUTCMonth(d.getUTCMonth() - back[1]);
  const from = d.toISOString().slice(0, 10);
  return dates.find((x) => x >= from) ?? first;
}

/** Zoom factor for one wheel notch (<1 zooms in); null means plain scroll, which never zooms. */
export function wheelZoom(e: {
  ctrlKey: boolean;
  metaKey: boolean;
  deltaY: number;
}): number | null {
  if (!e.ctrlKey && !e.metaKey) return null;
  return e.deltaY > 0 ? 1.15 : 0.87;
}

export type Call = {
  low: [number, number];
  likely: [number, number];
  high: [number, number];
};
export type BandPoint = {
  time: string;
  lo80: number;
  hi80: number;
  lo50: number;
  hi50: number;
  mid: number;
};
/** The three-month horizon, in trading days: the forecast is drawn to here and no further. */
export const HORIZON_DAYS = 63;
/** The published calls (one row a horizon) as the chart's two-node call: one month and the three-month horizon. The rows
 * carry the low and high levels only, so the middle of each range is the half-way point and the 1-month node is read off the
 * 3-month one by the square-root-of-time rule. Null when the 3-month row is missing or a level is. */
export function callFromViews(
  rows: { horizon_days: number; could_rise_to: number | null; sell_at_once_at: number | null }[],
  lastClose: number,
): Call | null {
  const a = rows.find((r) => r.horizon_days === HORIZON_DAYS);
  if (!a) return null;
  const lo3 = a.sell_at_once_at ?? 0;
  const hi3 = a.could_rise_to ?? 0;
  if (!(lo3 > 0 && hi3 > 0 && lo3 <= hi3)) return null;
  const k = Math.sqrt(30 / 91);
  const lo1 = lastClose + (lo3 - lastClose) * k;
  const hi1 = lastClose + (hi3 - lastClose) * k;
  const mid = (lo: number, hi: number) => (lo + hi) / 2;
  return {
    low: [lo1, lo3],
    likely: [mid(lo1, hi1), mid(lo3, hi3)],
    high: [hi1, hi3],
  };
}
const HZ: [number, number][] = [
  [0, 30],
  [1, 91],
];
const K50 = 0.674 / 1.282;

/** Forecast bands from the 10th/50th/90th percentile at 1 and 3 months; spread grows with sqrt(time). */
export function bandsOf(call: Call | null, lastDate: string, lastClose: number) {
  if (!call) return null;
  const nodes = HZ.map(([i, days]) => {
    const lo = call.low[i] as number;
    const mid = call.likely[i] as number;
    const hi = call.high[i] as number;
    return {
      days,
      time: addDays(lastDate, days),
      lo80: lo,
      hi80: hi,
      mid,
      lo50: mid - (mid - lo) * K50,
      hi50: mid + (hi - mid) * K50,
    };
  });
  if (nodes.some((n) => !(n.lo80 <= n.mid && n.mid <= n.hi80))) return null;
  const z = {
    days: 0,
    lo80: lastClose,
    hi80: lastClose,
    mid: lastClose,
    lo50: lastClose,
    hi50: lastClose,
  };
  const all = [z, ...nodes];
  type F = "lo80" | "hi80" | "lo50" | "hi50" | "mid";
  const at = (d: number, f: F) => {
    const u = Math.sqrt(d);
    for (let i = 1; i < all.length; i++) {
      const a = all[i - 1] as (typeof all)[number];
      const b = all[i] as (typeof all)[number];
      if (d <= b.days) {
        const t = (u - Math.sqrt(a.days)) / (Math.sqrt(b.days) - Math.sqrt(a.days));
        return a[f] + (b[f] - a[f]) * t;
      }
    }
    return (all[all.length - 1] as (typeof all)[number])[f];
  };
  const points: BandPoint[] = [
    {
      time: lastDate,
      lo80: lastClose,
      hi80: lastClose,
      lo50: lastClose,
      hi50: lastClose,
      mid: lastClose,
    },
  ];
  for (let d = 1; d <= 91; d++) {
    const time = addDays(lastDate, d);
    if (!isWeekday(time)) continue;
    points.push({
      time,
      lo80: at(d, "lo80"),
      hi80: at(d, "hi80"),
      lo50: at(d, "lo50"),
      hi50: at(d, "hi50"),
      mid: at(d, "mid"),
    });
  }
  return { nodes, points };
}

/** Axis label like v2: "Dec ’25" for months, the year for January. */
export function monthLabel(iso: string): string {
  const d = parse(iso);
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][
    d.getUTCMonth()
  ];
  return d.getUTCMonth() === 0
    ? String(d.getUTCFullYear())
    : `${m} ’${String(d.getUTCFullYear()).slice(2)}`;
}

/** The bars with the latest price laid on the end: the last point's close moves on the same day (its range widens to hold it), a later
 *  day adds a flat point, an earlier day changes nothing. */
export function withLatestClose(bars: Ohlc[], day: string, close: number): Ohlc[] {
  const last = bars[bars.length - 1];
  if (!last || day < last.time) return bars;
  if (day === last.time)
    return [
      ...bars.slice(0, -1),
      { ...last, close, high: Math.max(last.high, close), low: Math.min(last.low, close) },
    ];
  return [...bars, { time: day, open: close, high: close, low: close, close, volume: 0 }];
}

/** The most of the view the forecast may take. */
export const FORECAST_SHARE = 0.2;
/** The logical range to show: history from bar `from` to the last bar `last`, then room for the forecast. The forecast takes the
 * right fifth on a year (63 bars beside 252), shrinks to its own width when zoomed out and is cut at the fifth when zoomed in. */
export function viewRange(last: number, from: number, aheadBars: number = HORIZON_DAYS) {
  const hist = Math.max(4, last - from);
  const ahead = Math.min(aheadBars, (hist * FORECAST_SHARE) / (1 - FORECAST_SHARE));
  return { from: last - hist, to: last + ahead };
}

/** The 52-week high and low at each bar from the first day a full year is held (an earlier bar would be a shorter window). */
export function rollingRange(bars: Ohlc[]): { hi: Point[]; lo: Point[] } {
  const hi: Point[] = [];
  const lo: Point[] = [];
  const first = bars[0];
  if (!first) return { hi, lo };
  const ready = addDays(first.time, 365);
  let start = 0;
  bars.forEach((b, i) => {
    if (b.time < ready) return;
    const from = addDays(b.time, -365);
    while ((bars[start] as Ohlc).time <= from) start++;
    let h = -Infinity;
    let l = Infinity;
    for (let j = start; j <= i; j++) {
      const x = bars[j] as Ohlc;
      if (x.high > h) h = x.high;
      if (x.low < l) l = x.low;
    }
    hi.push({ time: b.time, value: h });
    lo.push({ time: b.time, value: l });
  });
  return { hi, lo };
}

/** An index laid on the price: from the first bar at or after `from` that has an index close, the line is the price the stock would
 * have if it had moved with the index. A stock above the line is beating the index. */
export function rebased(bars: Ohlc[], index: (number | null)[], from: number): Point[] {
  const base = index.findIndex((v, i) => i >= from && v !== null && v > 0);
  if (base < 0) return [];
  const b0 = bars[base] as Ohlc;
  const v0 = index[base] as number;
  const out: Point[] = [];
  for (let i = base; i < bars.length; i++) {
    const v = index[i];
    if (v === null || v === undefined) continue;
    out.push({ time: (bars[i] as Ohlc).time, value: +((b0.close * v) / v0).toFixed(2) });
  }
  return out;
}

const pct = (a: number, b: number) => (b / a - 1) * 100;
/** The one plain sentence under the chart: the year's move (or the move since our first price, under a year), the lead or lag against
 * the Nifty and, with a full year held, how far the price sits from its 52-week high. `t` looks words up. Empty when there is no price. */
export function chartSentence(
  bars: Ohlc[],
  nf: (number | null)[] | undefined,
  t: (key: string) => string,
): string {
  const last = bars[bars.length - 1];
  const first = bars[0];
  if (!last || !first) return "";
  const yearAgo = addDays(last.time, -365);
  const full = first.time <= yearAgo;
  let base = 0;
  if (full) for (let i = 0; i < bars.length && (bars[i] as Ohlc).time <= yearAgo; i++) base = i;
  const move = pct((bars[base] as Ohlc).close, last.close);
  const rounded = Math.round(Math.abs(move));
  const dir = rounded < 1 ? "flat" : move > 0 ? "up" : "down";
  const span = t(full ? "stock.sent.year" : "stock.sent.listed");
  const parts = [t(`stock.sent.${dir}`).replace("{p}", String(rounded)).replace("{span}", span)];
  const n0 = nf?.[base];
  const n1 = nf?.[bars.length - 1];
  if (n0 && n1) {
    const gap = Math.round(move - pct(n0, n1));
    const key = gap > 0 ? "stock.sent.ahead" : gap < 0 ? "stock.sent.behind" : "stock.sent.level";
    parts.push(t(key).replace("{n}", String(Math.abs(gap))));
  }
  let text = `${parts.join(", ")}.`;
  if (full) {
    const top = rollingRange(bars).hi.at(-1)?.value ?? last.close;
    const below = Math.round(-pct(top, last.close));
    text += ` ${t(below < 1 ? "stock.sent.atHigh" : "stock.sent.belowHigh").replace("{p}", String(below))}`;
  }
  return text;
}
