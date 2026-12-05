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

export function sma(bars: { time: string; close: number }[], days: number): Point[] {
  const out: Point[] = [];
  let sum = 0;
  bars.forEach((b, i) => {
    sum += b.close;
    const old = bars[i - days];
    if (old) sum -= old.close;
    if (i >= days - 1) out.push({ time: b.time, value: +(sum / days).toFixed(2) });
  });
  return out;
}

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
  low: [number, number, number];
  likely: [number, number, number];
  high: [number, number, number];
};
export type BandPoint = {
  time: string;
  lo80: number;
  hi80: number;
  lo50: number;
  hi50: number;
  mid: number;
};
/** The published calls (one row a horizon, 63 and 126 trading days) as the chart's three-node call. The rows carry the
 * low and high levels only, so the middle of each range is the half-way point and the 1-month node is read off the
 * 3-month one by the square-root-of-time rule. Null when either horizon is missing or a level is. */
export function callFromViews(
  rows: { horizon_days: number; could_rise_to: number | null; sell_at_once_at: number | null }[],
  lastClose: number,
): Call | null {
  const pick = (h: number) => rows.find((r) => r.horizon_days === h);
  const a = pick(63);
  const b = pick(126);
  if (!a || !b) return null;
  const [lo3, hi3, lo6, hi6] = [
    a.sell_at_once_at,
    a.could_rise_to,
    b.sell_at_once_at,
    b.could_rise_to,
  ].map((x) => x ?? 0) as [number, number, number, number];
  if (![lo3, hi3, lo6, hi6].every((x) => x > 0)) return null;
  if (!(lo3 <= hi3 && lo6 <= hi6)) return null;
  const k = Math.sqrt(30 / 91);
  const lo1 = lastClose + (lo3 - lastClose) * k;
  const hi1 = lastClose + (hi3 - lastClose) * k;
  const mid = (lo: number, hi: number) => (lo + hi) / 2;
  return {
    low: [lo1, lo3, lo6],
    likely: [mid(lo1, hi1), mid(lo3, hi3), mid(lo6, hi6)],
    high: [hi1, hi3, hi6],
  };
}
const HZ: [number, number][] = [
  [0, 30],
  [1, 91],
  [2, 182],
];
const K50 = 0.674 / 1.282;

/** Forecast bands from the 10th/50th/90th percentile at 1, 3 and 6 months; spread grows with sqrt(time). */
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
  for (let d = 1; d <= 182; d++) {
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
