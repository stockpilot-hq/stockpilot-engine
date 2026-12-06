import { describe, expect, it } from "vitest";
import type { Ohlc } from "../../charts/series";
import { rangePosition, yearView } from "./figures";

const bar = (time: string, close: number, high = close): Ohlc => ({
  time,
  open: close,
  high,
  low: close,
  close,
  volume: 1,
});

describe("yearView", () => {
  const bars = [
    bar("2025-06-01", 90),
    bar("2025-11-27", 100),
    bar("2026-06-01", 140, 150),
    bar("2026-11-27", 120),
  ];
  it("measures the change on the close a year before and the gap to the year's high", () => {
    const v = yearView(bars);
    expect(v).toMatchObject({ since: null, high: 150, highOn: "2026-06-01" });
    expect(v?.change).toBeCloseTo(20, 6);
    expect(v?.belowHigh).toBeCloseTo(20, 6);
  });
  it("says 'since' the first day when the history is under a year", () => {
    const v = yearView(bars.slice(2));
    expect(v?.since).toBe("2026-06-01");
    expect(v?.change).toBeCloseTo(-14.29, 1);
  });
  it("is null with fewer than two bars", () => {
    expect(yearView([bar("2026-11-27", 1)])).toBeNull();
  });
});

describe("rangePosition", () => {
  it("places a price on the low-to-high bar, clamped at the ends", () => {
    expect(rangePosition(100, 180, 140)).toBe(50);
    expect(rangePosition(100, 180, 90)).toBe(0);
    expect(rangePosition(100, 180, 200)).toBe(100);
    expect(rangePosition(100, 100, 100)).toBe(50);
  });
});
