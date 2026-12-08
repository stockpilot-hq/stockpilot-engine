import { describe, expect, it } from "vitest";
import bn from "../words/stock.bn.json";
import en from "../words/stock.en.json";
import { DEFAULT_LAYERS, LAYERS, layersAvailable } from "./StockChart";
import {
  addDays,
  bandsOf,
  callFromCall,
  type Ohlc,
  rebased,
  rollingRange,
  viewRange,
} from "./series";

describe("forecast from the stock's call", () => {
  const call = (low: number | null, likely: number | null, high: number | null) => ({
    low,
    likely,
    high,
  });
  it("builds a band that starts at the last close, widens and ends at the call's three-month range", () => {
    const c = callFromCall(call(90, 104, 120), 100);
    expect(c).not.toBeNull();
    const b = bandsOf(c, "2026-11-27", 100);
    const end = b?.points[b.points.length - 1];
    expect(end?.lo80).toBeCloseTo(90, 0);
    expect(end?.mid).toBeCloseTo(104, 0);
    expect(end?.hi80).toBeCloseTo(120, 0);
    expect((end?.time ?? "9") <= "2027-02-26").toBe(true); // 91 days out
    expect(b?.points.length).toBeLessThan(70);
  });
  it("takes the middle of the range when the call gives no likely price", () => {
    const b = bandsOf(callFromCall(call(90, null, 120), 100), "2026-11-27", 100);
    expect(b?.points[b.points.length - 1]?.mid).toBeCloseTo(105, 0);
  });
  it("keeps a likely price that sits outside the range inside it", () => {
    expect(bandsOf(callFromCall(call(90, 130, 120), 100), "2026-11-27", 100)).not.toBeNull();
  });
  it("draws nothing when a level is missing or the range is upside down", () => {
    expect(callFromCall(call(90, 100, null), 100)).toBeNull();
    expect(callFromCall(call(null, 100, 120), 100)).toBeNull();
    expect(callFromCall(call(130, 100, 120), 100)).toBeNull();
  });
});

describe("what the chart opens with", () => {
  it("shows the price and the forecast, not the averages or the volume (RULES 21)", () => {
    expect(DEFAULT_LAYERS).toMatchObject({ vol: false, avg: false, band: true, levels: true });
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

describe("layers", () => {
  const call = { low: [1, 1], likely: [1, 1], high: [1, 1] } as never;
  it("has a plain label in English and Bengali for each layer", () => {
    for (const k of LAYERS) {
      expect((en as Record<string, string>)[`layer.${k}`]?.length).toBeGreaterThan(3);
      expect((bn as Record<string, string>)[`layer.${k}`]?.length).toBeGreaterThan(3);
    }
  });
  const days = (from: string, n: number): Ohlc[] =>
    Array.from({ length: n }, (_, i) => ({
      time: addDays(from, i),
      open: 1,
      high: 2,
      low: 1,
      close: 2,
      volume: 1,
    }));
  const year = days("2025-01-01", 400);
  it("offers every layer when the stock has all the data", () => {
    const col = [1, 2];
    const all = layersAvailable(
      { ma50: col, ma200: col, nf: col, sx: col },
      call,
      { up: 5, down: 3 },
      1,
      year,
    );
    expect(all).toEqual(LAYERS);
  });
  it("offers only what it can draw: no index, no sector, no call, no trades, no levels", () => {
    expect(layersAvailable({}, null, null, 0, year)).toEqual(["vol", "range52"]);
    expect(
      layersAvailable({ ma50: [null, null] }, null, { up: null, down: null }, 0, year),
    ).toEqual(["vol", "range52"]);
    expect(layersAvailable({ nf: [null, 2] }, null, { up: null, down: 3 }, 2, year)).toEqual([
      "vol",
      "range52",
      "nifty",
      "levels",
      "trades",
    ]);
  });
  it("offers no 52-week range for a stock listed under a year ago", () => {
    expect(layersAvailable({}, null, null, 0, days("2026-06-01", 100))).toEqual(["vol"]);
    expect(layersAvailable({}, null, null, 0, [])).toEqual([]);
  });
});
