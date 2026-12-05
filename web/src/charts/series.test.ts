import { describe, expect, it } from "vitest";
import {
  bandsOf,
  callFromViews,
  monthLabel,
  rangeStart,
  sma,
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
  it("averages over the window", () => {
    const bars = [1, 2, 3, 4].map((c, i) => ({ time: `2026-01-0${i + 1}`, close: c }));
    expect(sma(bars, 2).map((p) => p.value)).toEqual([1.5, 2.5, 3.5]);
  });
  it("plain scroll never zooms; Ctrl or Cmd scroll does", () => {
    expect(wheelZoom({ ctrlKey: false, metaKey: false, deltaY: -100 })).toBeNull();
    expect(wheelZoom({ ctrlKey: true, metaKey: false, deltaY: -100 })).toBeLessThan(1);
    expect(wheelZoom({ ctrlKey: false, metaKey: true, deltaY: 100 })).toBeGreaterThan(1);
  });
  it("starts every range at the right day, never before listing", () => {
    expect(rangeStart("1Y", dates)).toBe("2025-11-27");
    expect(rangeStart("6M", dates)).toBe("2026-05-27");
    expect(rangeStart("1M", dates)).toBe("2026-11-26");
    expect(rangeStart("3M", dates)).toBe("2026-11-26");
    expect(rangeStart("All", dates)).toBe("2021-11-26");
    expect(rangeStart("5Y", dates)).toBe("2025-11-27"); // first date on or after 5 years back
  });
  it("widens the band with time and rejects a broken one", () => {
    const call = { low: [90, 80, 70], likely: [100, 100, 100], high: [110, 120, 130] } as never;
    const b = bandsOf(call, "2026-11-27", 100);
    const w = (i: number) => (b?.points[i]?.hi80 ?? 0) - (b?.points[i]?.lo80 ?? 0);
    expect(w(60)).toBeGreaterThan(w(5));
    expect(
      bandsOf(
        { low: [120, 80, 70], likely: [100, 100, 100], high: [110, 120, 130] },
        "2026-11-27",
        100,
      ),
    ).toBeNull();
  });
  it("labels months like v2", () => {
    expect(monthLabel("2025-12-03")).toBe("Dec ’25");
    expect(monthLabel("2026-01-02")).toBe("2026");
  });
});

describe("forecast from published calls", () => {
  const row = (h: number, lo: number | null, hi: number | null) => ({
    horizon_days: h,
    sell_at_once_at: lo,
    could_rise_to: hi,
  });
  it("builds a band that starts at the last close and widens", () => {
    const c = callFromViews([row(63, 90, 120), row(126, 80, 140)], 100);
    expect(c).not.toBeNull();
    const b = bandsOf(c, "2026-11-27", 100);
    const end = b?.points[b.points.length - 1];
    expect(end?.lo80).toBeCloseTo(80);
    expect(end?.hi80).toBeCloseTo(140);
  });
  it("draws nothing when a horizon or a level is missing", () => {
    expect(callFromViews([row(63, 90, 120)], 100)).toBeNull();
    expect(callFromViews([row(63, 90, null), row(126, 80, 140)], 100)).toBeNull();
    expect(callFromViews([row(63, 130, 120), row(126, 80, 140)], 100)).toBeNull();
  });
});
