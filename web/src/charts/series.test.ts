import { describe, expect, it } from "vitest";
import {
  bandRange,
  bandsOf,
  monthLabel,
  RANGES,
  rangeStart,
  tradeDays,
  wheelZoom,
  withLatestClose,
} from "./series";

describe("withLatestClose", () => {
  const bar = (time: string, close: number) => ({
    time,
    open: 98,
    high: 101,
    low: 97,
    close,
    volume: 5,
  });
  const bars = [bar("2026-11-26", 98), bar("2026-11-27", 100)];
  it("moves the last point's close on the same day and widens its range to hold it", () => {
    expect(withLatestClose(bars, "2026-11-27", 104.5)[1]).toEqual({
      time: "2026-11-27",
      open: 98,
      high: 104.5,
      low: 97,
      close: 104.5,
      volume: 5,
    });
    expect(withLatestClose(bars, "2026-11-27", 95)[1]).toMatchObject({ low: 95, close: 95 });
  });
  it("adds the next day's point for a later day, and ignores an earlier one", () => {
    expect(withLatestClose(bars, "2026-11-28", 103)[2]).toEqual({
      time: "2026-11-28",
      open: 103,
      high: 103,
      low: 103,
      close: 103,
      volume: 0,
    });
    expect(withLatestClose(bars, "2026-11-25", 90)).toEqual(bars);
    expect(withLatestClose([], "2026-11-25", 90)).toEqual([]);
  });
});

const dates = ["2021-11-26", "2025-11-27", "2026-05-27", "2026-11-26", "2026-11-27"];
describe("chart maths", () => {
  it("plain scroll never zooms; Ctrl or Cmd scroll does", () => {
    expect(wheelZoom({ ctrlKey: false, metaKey: false, deltaY: -100 })).toBeNull();
    expect(wheelZoom({ ctrlKey: true, metaKey: false, deltaY: -100 })).toBeLessThan(1);
    expect(wheelZoom({ ctrlKey: false, metaKey: true, deltaY: 100 })).toBeGreaterThan(1);
  });
  it("offers the approved ranges and Max: 1M, 6M, 1Y, 5Y, Max (RULES 21)", () => {
    expect(RANGES).toEqual(["1M", "6M", "1Y", "5Y", "Max"]);
  });
  it("starts every range at the right day, never before listing", () => {
    expect(rangeStart("1Y", dates)).toBe("2025-11-27");
    expect(rangeStart("6M", dates)).toBe("2026-05-27");
    expect(rangeStart("1M", dates)).toBe("2026-11-26");
    expect(rangeStart("Max", dates)).toBe(dates[0]); // the whole history held
    expect(rangeStart("5Y", dates)).toBe("2025-11-27"); // first date on or after 5 years back
  });
  it("widens the band with time and rejects a broken one", () => {
    const call = { low: [90, 80], likely: [100, 100], high: [110, 120] } as never;
    const b = bandsOf(call, "2026-11-27", 100);
    const w = (i: number) => (b?.points[i]?.hi80 ?? 0) - (b?.points[i]?.lo80 ?? 0);
    expect(w(60)).toBeGreaterThan(w(5));
    expect(
      bandsOf({ low: [120, 80], likely: [100, 100], high: [110, 120] }, "2026-11-27", 100),
    ).toBeNull();
  });
  it("labels months like v2", () => {
    expect(monthLabel("2025-12-03")).toBe("Dec ’25");
    expect(monthLabel("2026-01-02")).toBe("2026");
  });
});

describe("tradeDays", () => {
  const dates = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"];
  const buy = (date: string, qty = 1) => ({ date, kind: "buy" as const, qty, price: 10 });
  const sell = (date: string, qty = 1) => ({ date, kind: "sell" as const, qty, price: 10 });
  it("is one dot per day however many trades the day had", () => {
    const days = tradeDays([buy("2026-11-03"), buy("2026-11-03", 5), buy("2026-11-05")], dates);
    expect(days.map((d) => [d.time, d.kind, d.trades.length])).toEqual([
      ["2026-11-03", "buy", 2],
      ["2026-11-05", "buy", 1],
    ]);
  });
  it("is a split dot on a day with both a buy and a sell", () => {
    const days = tradeDays([sell("2026-11-04"), buy("2026-11-04")], dates);
    expect(days).toHaveLength(1);
    expect(days[0]?.kind).toBe("both");
  });
  it("sits a trade on a closed day on the next day the market was open", () => {
    expect(tradeDays([sell("2026-11-01")], dates)[0]?.time).toBe("2026-11-02");
  });
  it("draws no dot for a trade after the last day held", () => {
    expect(tradeDays([buy("2026-11-09")], dates)).toEqual([]);
  });
  it("lists the days in time order", () => {
    const days = tradeDays([buy("2026-11-05"), sell("2026-11-02")], dates);
    expect(days.map((d) => d.time)).toEqual(["2026-11-02", "2026-11-05"]);
  });
});

describe("bandRange", () => {
  const pt = (time: string, mid: number, lo50: number, hi50: number) => ({
    time,
    mid,
    lo50,
    hi50,
    lo80: lo50 - 10,
    hi80: hi50 + 10,
  });
  it("is the prices the likely line and the inner band reach in the shown days, so the chart's scale keeps them in view", () => {
    const pts = [
      pt("2026-12-08", 100, 100, 100),
      pt("2027-01-08", 104, 96, 112),
      pt("2027-03-08", 110, 90, 130),
    ];
    expect(bandRange(pts, "2026-12-01", "2027-02-01")).toEqual({ minValue: 96, maxValue: 112 });
  });
  it("is null when no band day is shown", () => {
    expect(bandRange([pt("2027-01-08", 104, 96, 112)], "2026-01-01", "2026-06-01")).toBeNull();
  });
});
