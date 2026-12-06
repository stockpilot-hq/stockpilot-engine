import { describe, expect, it } from "vitest";
import bn from "../words/stock.bn.json";
import en from "../words/stock.en.json";
import { LAYERS, layersAvailable } from "./StockChart";
import {
  bandsOf,
  callFromViews,
  chartSentence,
  type Ohlc,
  rebased,
  rollingRange,
  viewRange,
} from "./series";

describe("forecast from published calls", () => {
  const row = (h: number, lo: number | null, hi: number | null) => ({
    horizon_days: h,
    sell_at_once_at: lo,
    could_rise_to: hi,
  });
  it("builds a band that starts at the last close, widens and ends at the three-month horizon", () => {
    const c = callFromViews([row(63, 90, 120), row(126, 80, 140)], 100);
    expect(c).not.toBeNull();
    const b = bandsOf(c, "2026-11-27", 100);
    const end = b?.points[b.points.length - 1];
    expect(end?.lo80).toBeCloseTo(90, 0);
    expect(end?.hi80).toBeCloseTo(120, 0);
    expect((end?.time ?? "9") <= "2027-02-26").toBe(true); // 91 days out: the six-month extrapolation is gone
    expect(b?.points.length).toBeLessThan(70);
  });
  it("needs only the three-month row", () => {
    expect(callFromViews([row(63, 90, 120)], 100)).not.toBeNull();
  });
  it("draws nothing when the horizon or a level is missing", () => {
    expect(callFromViews([row(126, 80, 140)], 100)).toBeNull();
    expect(callFromViews([row(63, 90, null)], 100)).toBeNull();
    expect(callFromViews([row(63, 130, 120)], 100)).toBeNull();
  });
});

describe("what the chart shows", () => {
  it("gives the forecast a fifth of the width on a year, and never more on a short zoom", () => {
    const year = viewRange(1000, 1000 - 252, 63);
    expect(year.to - year.from).toBeCloseTo(315);
    expect((year.to - 1000) / (year.to - year.from)).toBeCloseTo(0.2);
    const month = viewRange(1000, 1000 - 21, 63);
    expect((month.to - 1000) / (month.to - month.from)).toBeCloseTo(0.2);
  });
  it("shrinks the forecast to its own width when zoomed out to the whole life", () => {
    const life = viewRange(1500, 0, 63);
    expect(life.from).toBe(0);
    expect(life.to).toBe(1563);
  });

  const bar = (time: string, high: number, low: number): Ohlc => ({
    time,
    open: low,
    high,
    low,
    close: high,
    volume: 1,
  });
  it("tracks the 52-week high and low, only from the day a full year is held", () => {
    const bars = [
      bar("2025-01-02", 100, 90),
      bar("2025-06-02", 150, 120),
      bar("2025-12-01", 130, 110),
      bar("2026-01-05", 125, 105),
      bar("2026-07-01", 128, 118),
    ];
    const { hi, lo } = rollingRange(bars);
    expect(hi.map((p) => p.time)).toEqual(["2026-01-05", "2026-07-01"]);
    expect(hi.map((p) => p.value)).toEqual([150, 130]); // the 150 of 2025-06-02 is over a year old by 2026-07-01
    // on 2026-01-05 the window starts 2025-01-06, so the 2025-01-02 low has dropped out
    expect(lo.map((p) => p.value)).toEqual([105, 105]);
  });
  it("lays an index on the price at the start of the view, so a stock above it is beating it", () => {
    const bars = [bar("a", 100, 100), bar("b", 110, 110), bar("c", 120, 120)];
    expect(rebased(bars, [null, 20000, 21000], 0)).toEqual([
      { time: "b", value: 110 },
      { time: "c", value: 115.5 },
    ]);
    expect(rebased(bars, [10, 11, 12], 1).map((p) => p.value)).toEqual([110, 120]);
    expect(rebased(bars, [null, null, null], 0)).toEqual([]);
  });
});

describe("the sentence under the chart", () => {
  const files = { en, bn } as Record<string, Record<string, string>>;
  const words = (lang: string) => (k: string) => files[lang]?.[k.replace("stock.", "")] ?? k;
  const t = words("en");
  const days = (n: number, close: (i: number) => number) =>
    Array.from({ length: n }, (_, i): Ohlc => {
      const d = new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
      return { time: d, open: close(i), high: close(i), low: close(i), close: close(i), volume: 1 };
    });
  it("says the year's move, the lead over the Nifty and the distance from the 52-week high", () => {
    const bars = days(400, (i) => (i < 200 ? 100 + i : 300 - (i - 200)));
    const nf = bars.map((_, i) => 1000 + i);
    expect(chartSentence(bars, nf, t)).toBe(
      "Down 25% over the past year, 60 points behind the Nifty. It is 66% below its 52-week high.",
    );
  });
  it("says at the high when the last close is the year's top", () => {
    const bars = days(400, (i) => 100 + i);
    expect(chartSentence(bars, undefined, t)).toBe(
      "Up 272% over the past year. It is at its 52-week high.",
    );
  });
  it("says behind the Nifty when the index did better", () => {
    const bars = days(400, () => 100);
    const nf = bars.map((_, i) => 1000 + i);
    expect(chartSentence(bars, nf, t)).toBe(
      "Little changed over the past year, 35 points behind the Nifty. It is at its 52-week high.",
    );
  });
  it("drops the 52-week part and counts from the first price when under a year is held", () => {
    const bars = days(100, (i) => 100 + i);
    expect(chartSentence(bars, undefined, t)).toBe("Up 99% since our first price.");
  });
  it("is empty with nothing to say, and reads in Bengali too", () => {
    expect(chartSentence([], undefined, t)).toBe("");
    const bars = days(400, (i) => 100 + i);
    const out = chartSentence(bars, undefined, words("bn"));
    expect(out).not.toMatch(/\{|stock\./);
    expect(out).toContain("272");
  });
});

describe("layers", () => {
  const call = { low: [1, 1], likely: [1, 1], high: [1, 1] } as never;
  it("has a plain label in English and Bengali for each layer", () => {
    for (const k of LAYERS) {
      expect((en as Record<string, string>)[`layer.${k}`]?.length).toBeGreaterThan(3);
      expect((bn as Record<string, string>)[`layer.${k}`]?.length).toBeGreaterThan(3);
    }
  });
  it("offers every layer when the stock has all the data", () => {
    const col = [1, 2];
    const all = layersAvailable(
      { ma50: col, ma200: col, nf: col, sx: col },
      call,
      { up: 5, down: 3 },
      1,
      2,
    );
    expect(all).toEqual(LAYERS);
  });
  it("offers only what it can draw: no index, no sector, no call, no trades, no levels", () => {
    expect(layersAvailable({}, null, null, 0, 300)).toEqual(["vol", "range52"]);
    expect(layersAvailable({ ma50: [null, null] }, null, { up: null, down: null }, 0, 2)).toEqual([
      "vol",
      "range52",
    ]);
    expect(layersAvailable({ nf: [null, 2] }, null, { up: null, down: 3 }, 2, 2)).toEqual([
      "vol",
      "range52",
      "nifty",
      "levels",
      "trades",
    ]);
  });
});
