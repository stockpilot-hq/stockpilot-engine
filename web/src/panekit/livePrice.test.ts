// The Live price decisions, on a recorded prices overlay (the 15-minute quotes run of 4 Dec 2026, 11:45 IST) and the levels the night's
// calls published for the same stocks (`up_at`, `down_at`: the price at which the view moves up or down a step).
import type { BundleStock, CallOverlay, PricesOverlay } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { type LiveRow, layLive, livePrice, priceNote } from "./livePrice";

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
const at = (hhmm: string) => new Date(`2026-12-04T${hhmm}:00+05:30`);
const noon = at("12:00");
const morning: PricesOverlay = { as_of: "2026-12-04", prices: overlay.prices };
const nowAt = (symbol: keyof typeof levels, o: PricesOverlay | null = overlay, when = noon) =>
  livePrice(screen, symbol, o, when, levels[symbol]);

describe("livePrice: the shown price", () => {
  it("is the live quote with its time, its day move and the day it is of", () => {
    expect(nowAt("INSIDE")).toEqual({
      price: 100.4,
      prev: 100,
      move: expect.closeTo(0.4, 6),
      asOf: "2026-12-04",
      at: "2026-12-04T11:45:00+05:30",
      crossing: null,
    });
  });
  it("is the screen's close, with its day, when no overlay is written or it holds no such stock", () => {
    const close = {
      price: 100,
      prev: 99,
      move: expect.closeTo(1.0101, 3),
      asOf: "2026-12-03",
      at: null,
      crossing: null,
    };
    expect(livePrice(screen, "ZZZ", overlay, noon)).toEqual(close);
    expect(livePrice(screen, "ABOVE", null, noon)).toEqual(close);
    expect(livePrice(screen, "ABOVE", undefined, noon)).toEqual(close);
  });
  it("is the screen's close when the overlay is of an earlier day", () => {
    expect(livePrice(screen, "ABOVE", { ...overlay, as_of: "2026-12-02" }, noon)).toMatchObject({
      price: 100,
      at: null,
    });
  });
  it("takes the morning run's overlay as a close with no time, which never ages out", () => {
    const next = new Date("2026-12-07T09:00:00+05:30");
    expect(nowAt("ABOVE", morning, next)).toMatchObject({
      price: 121.5,
      asOf: "2026-12-04",
      at: null,
    });
  });
  it("keeps a live quote within the window of a 15-minute run, and drops it after", () => {
    expect(nowAt("ABOVE", overlay, at("12:20"))).toMatchObject({ price: 121.5, at: overlay.at });
    expect(nowAt("ABOVE", overlay, at("12:30"))).toMatchObject({
      price: 100,
      asOf: "2026-12-03",
      at: null,
    });
  });
  it("has no move when the close before it is missing or zero", () => {
    expect(livePrice({ ...screen, prev_close: null }, "ZZZ", null, noon).move).toBeNull();
    expect(livePrice({ ...screen, prev_close: 0 }, "ZZZ", null, noon).move).toBeNull();
  });
});

describe("livePrice: the crossing mark", () => {
  it("marks a live price above the level that moves the view up, and one below the level that moves it down", () => {
    expect(nowAt("ABOVE").crossing).toEqual({ side: "up", level: 120 });
    expect(nowAt("BELOW").crossing).toEqual({ side: "down", level: 80 });
  });
  it("marks a price that has reached a level, not only passed it", () => {
    expect(nowAt("AT_UP").crossing).toEqual({ side: "up", level: 110 });
  });
  it("does not mark a price between the levels", () => {
    expect(nowAt("INSIDE").crossing).toBeNull();
  });
  it("ignores a level the call does not have, and a stock with no levels", () => {
    expect(nowAt("NOUP").crossing).toBeNull();
    expect(livePrice(screen, "ABOVE", overlay, noon, null).crossing).toBeNull();
    expect(livePrice(screen, "ABOVE", overlay, noon).crossing).toBeNull();
    expect(
      livePrice(screen, "ABOVE", overlay, noon, { up_at: null, down_at: null }).crossing,
    ).toBeNull();
  });
  it("marks only a live quote: a close past a level is the night's own call, already in the view", () => {
    expect(nowAt("ABOVE", morning).crossing).toBeNull();
    expect(livePrice(screen, "ZZZ", null, noon, { up_at: 90, down_at: null }).crossing).toBeNull();
  });
});

describe("layLive: a list of rows", () => {
  const row = (symbol: string, over: Partial<LiveRow> = {}): LiveRow => ({
    symbol,
    verdict: null,
    strength: null,
    price: 100,
    prev: 99,
    priceOn: "2026-12-03",
    ...over,
  });
  const line = (over: Partial<BundleStock> = {}): BundleStock => ({
    close: 105,
    prev_close: 104.5,
    delivery_pct: 42,
    price_on: "2026-12-03",
    verdict: "Buy",
    chance: 0.61,
    call_on: "2026-12-03",
    ...over,
  });
  const lay = (
    rows: LiveRow[],
    lines: Record<string, BundleStock> | undefined,
    calls: Record<string, CallOverlay> | null = null,
    prices: PricesOverlay | null = overlay,
  ) => layLive(rows, { lines, calls, prices, now: noon });

  it("starts from the bundle's close, call and chance, joined by symbol, and keeps a row the bundle lacks", () => {
    const [a, b] = lay([row("ABOVE"), row("OTHER")], { ABOVE: line() }, null, null);
    expect(a).toMatchObject({
      price: 105,
      prev: 104.5,
      delivery: 42,
      verdict: "buy",
      strength: 61,
    });
    expect(b).toEqual(row("OTHER"));
  });
  it("lays the live quote over the close: price, day, time and crossing", () => {
    const [a] = lay([row("ABOVE", { levels: levels.ABOVE })], { ABOVE: line() });
    expect(a).toMatchObject({
      price: 121.5,
      prev: 118,
      priceOn: "2026-12-04",
      priceAt: overlay.at,
    });
    expect(a?.crossing).toEqual({ side: "up", level: 120 });
  });
  it("shows the close of the bundle's day when the quote is stale or missing", () => {
    const [a] = lay([row("ABOVE")], { ABOVE: line() }, null, {
      ...overlay,
      at: "2026-12-04T09:00:00+05:30",
    });
    expect(a).toMatchObject({ price: 105, priceOn: "2026-12-03" });
    expect(a?.priceAt).toBeUndefined();
  });
  it("gives a row with no call the bundle's price and exact previous close, but no word", () => {
    const [a] = lay([row("ABOVE", { noCall: true, prev: 104 })], { ABOVE: line() }, null, null);
    expect(a).toMatchObject({ price: 105, prev: 104.5, verdict: null, strength: null });
  });
  it("carries a thinly traded stock's mark from the bundle's line, and drops it once a real call is laid over", () => {
    const thin = line({ verdict: "No view yet", chance: null, thin: true });
    expect(lay([row("ABOVE")], { ABOVE: thin }, null, null)[0]).toMatchObject({
      verdict: null,
      thin: true,
    });
    expect(lay([row("ABOVE")], { ABOVE: line() }, null, null)[0]).toMatchObject({ thin: false });
  });
  it("keeps a word the portfolio rule has set", () => {
    const [a] = lay([row("ABOVE", { verdict: "trim" })], { ABOVE: line() }, null, null);
    expect(a).toMatchObject({ verdict: "trim", price: 105 });
  });
  it("lays a call recomputed today over the bundle's: its word, chance and levels, when it is of a later day", () => {
    const recomputed = {
      as_of: "2026-12-04",
      at: "2026-12-04T11:30:00+05:30",
      verdict: "Weak",
      chance: 0.2,
      up_at: 130,
      down_at: 90,
    } as unknown as CallOverlay;
    const [a] = lay(
      [row("ABOVE", { levels: levels.ABOVE })],
      { ABOVE: line() },
      { ABOVE: recomputed },
    );
    expect(a).toMatchObject({ verdict: "weak", strength: 20, levels: { up_at: 130, down_at: 90 } });
    expect(a?.crossing).toBeNull();
    const [same] = lay(
      [row("ABOVE")],
      { ABOVE: line({ call_on: "2026-12-04" }) },
      { ABOVE: recomputed },
      null,
    );
    expect(same).toMatchObject({ verdict: "buy", strength: 61 });
  });
});

describe("priceNote", () => {
  it("says the newest live quote's time and the newest close among rows with no live quote", () => {
    const rows = [
      { price: 1, priceOn: "2026-12-03" },
      { price: 1, priceOn: "2026-12-02" },
      { price: 1, priceOn: "2026-12-04", priceAt: "2026-12-04T11:45:00+05:30" },
    ];
    expect(priceNote(rows)).toEqual({ liveAt: "2026-12-04T11:45:00+05:30", closeOn: "2026-12-03" });
    expect(priceNote([])).toEqual({ liveAt: null, closeOn: null });
  });
});
