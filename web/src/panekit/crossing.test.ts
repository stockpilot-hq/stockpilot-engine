// The crossing decision, on a recorded prices overlay (the 15-minute quotes run of 4 Dec 2026, 11:45 IST) and the levels the night's
// calls published for the same stocks (`up_at`, `down_at`: the price at which the view moves up or down a step).
import type { PricesOverlay } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { crossing, freshOverlay } from "./crossing";
import { priceNow } from "./overlay";

const overlay: PricesOverlay = {
  as_of: "2026-12-04",
  at: "2026-12-04T11:45:00+05:30",
  prices: {
    ABOVE: { close: 121.5, prev_close: 118 },
    BELOW: { close: 78.2, prev_close: 84 },
    INSIDE: { close: 100.4, prev_close: 100 },
    NOUP: { close: 250, prev_close: 240 },
    AT_UP: { close: 110, prev_close: 105 },
  },
};
const levels = {
  ABOVE: { up_at: 120, down_at: 90 },
  BELOW: { up_at: 105, down_at: 80 },
  INSIDE: { up_at: 110, down_at: 92 },
  NOUP: { up_at: null, down_at: 200 },
  AT_UP: { up_at: 110, down_at: 95 },
};
const screen = { as_of: "2026-12-03", close: 100, prev_close: 99 };
const nowAt = (symbol: keyof typeof levels, o: PricesOverlay | null = overlay) =>
  priceNow(screen, symbol, o);

describe("crossing", () => {
  it("marks a live price above the level that moves the view up, and one below the level that moves it down", () => {
    expect(crossing(nowAt("ABOVE"), levels.ABOVE)).toEqual({ side: "up", level: 120 });
    expect(crossing(nowAt("BELOW"), levels.BELOW)).toEqual({ side: "down", level: 80 });
  });
  it("marks a price that has reached a level, not only passed it", () => {
    expect(crossing(nowAt("AT_UP"), levels.AT_UP)).toEqual({ side: "up", level: 110 });
  });
  it("does not mark a price between the levels", () => {
    expect(crossing(nowAt("INSIDE"), levels.INSIDE)).toBeNull();
  });
  it("ignores a level the call does not have, and a stock with no levels", () => {
    expect(crossing(nowAt("NOUP"), levels.NOUP)).toBeNull();
    expect(crossing(nowAt("ABOVE"), null)).toBeNull();
    expect(crossing(nowAt("ABOVE"), undefined)).toBeNull();
    expect(crossing(nowAt("ABOVE"), { up_at: null, down_at: null })).toBeNull();
  });
  it("marks only a live quote: a close that is past a level is the night's own call, already in the view", () => {
    const close = { as_of: "2026-12-04", prices: overlay.prices }; // the morning run's overlay: no `at`
    expect(crossing(nowAt("ABOVE", close), levels.ABOVE)).toBeNull();
    expect(crossing(screen, { up_at: 90, down_at: null })).toBeNull();
  });
});

describe("freshOverlay", () => {
  const at = (hhmm: string) => new Date(`2026-12-04T${hhmm}:00+05:30`);
  it("keeps a live quote while it is within the window of a 15-minute run", () => {
    expect(freshOverlay(overlay, at("11:46"))).toBe(overlay);
    expect(freshOverlay(overlay, at("12:20"))).toBe(overlay);
  });
  it("drops a quote older than that, so screens fall back to the last close and its date", () => {
    expect(freshOverlay(overlay, at("12:30"))).toBeNull();
    expect(freshOverlay(overlay, new Date("2026-12-07T09:00:00+05:30"))).toBeNull();
  });
  it("keeps the morning run's overlay, which is a close and has no time to age", () => {
    const close = { as_of: "2026-12-04", prices: overlay.prices };
    expect(freshOverlay(close, new Date("2026-12-07T09:00:00+05:30"))).toBe(close);
    expect(freshOverlay(null, at("11:46"))).toBeNull();
    expect(freshOverlay(undefined, at("11:46"))).toBeUndefined();
  });
});
