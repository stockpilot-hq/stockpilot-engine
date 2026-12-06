// The owner's view of a shared screen: which stocks are watched, held or hidden, joined by ISIN with the symbol as the fallback,
// and what Today says about the stocks that are held or watched. Pure: no screen, no fetch.

import { describe, expect, it } from "vitest";
import { type EventRow, listChange, type StockListRow, type TodayScreen } from "../payload/payload";
import type { OwnerData } from "../screens/screens";
import { ourEvents, ownerLens, todayCalls, todayView } from "./view";

const stock = (symbol: string, isin: string, over: Partial<StockListRow> = {}): StockListRow => ({
  symbol,
  isin,
  name: `${symbol} Mills`,
  sector: null,
  price: 100,
  prev_close: 99,
  price_on: "2026-12-03",
  delivery_pct: null,
  spark: [],
  rank: null,
  verdict: "Hold",
  chance: 0.45,
  stop_at: 80,
  call_on: "2026-12-03",
  ...over,
});

const owner = (over: Partial<OwnerData> = {}): OwnerData => ({
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
  ...over,
});
const star = (id: string, isin: string | null) => ({
  id,
  kind: "stock" as const,
  name: null,
  isin,
  added_at: "2026-11-01T10:00:00+05:30",
});

describe("the owner's lens on a screen", () => {
  it("joins by ISIN, so a renamed symbol keeps its star, its holding and its hiding", () => {
    const lens = ownerLens(
      owner({
        watch: [star("OLD", "INE000L00002")],
        held: [{ symbol: "OLD2", isin: "INE000M00003", quantity: 7 }],
        not_now: [
          {
            symbol: "OLD3",
            isin: "INE000N00004",
            until: "2999-01-01T00:00:00+05:30",
            created_at: "2026-11-01T10:00:00+05:30",
          },
        ],
      }),
    );
    expect(lens.isWatched(stock("NEW", "INE000L00002"))).toBe(true);
    expect(lens.heldQuantity(stock("NEW2", "INE000M00003"))).toBe(7);
    expect(lens.isHidden(stock("NEW3", "INE000N00004"))).toBe(true);
    expect(lens.isWatched(stock("OLD", "INE000Q00007"))).toBe(false); // the same symbol on another ISIN is another stock
  });

  it("falls back to the symbol for an owner row saved without an ISIN, and ignores funds", () => {
    const lens = ownerLens(
      owner({
        watch: [star("abc", null), { ...star("INF000", "INE000R00008"), kind: "fund" }],
        held: [{ symbol: "ABC", isin: null, quantity: 3 }],
      }),
    );
    expect(lens.isWatched(stock("ABC", "INE000O00005"))).toBe(true);
    expect(lens.heldQuantity(stock("ABC", "INE000O00005"))).toBe(3);
    expect(lens.heldQuantity(stock("XYZ", "INE000P00006"))).toBeNull();
    expect(lens.isWatched(stock("INF000", "INE000R00008"))).toBe(false);
  });
});

describe("Today's calls from the screen and the owner's data", () => {
  const list = [
    stock("AAA", "INE000A00001", { price: 79, stop_at: 80, verdict: "Hold" }),
    stock("BBB", "INE000B00002", { price: 100, verdict: "Hold" }),
    stock("CCC", "INE000C00003", { price: 50, verdict: "Buy", chance: 0.62 }),
    stock("DDD", "INE000D00004", { price: 50, verdict: "Buy", chance: 0.7 }),
  ];
  const mine = (over: Partial<OwnerData> = {}) =>
    owner({
      held: [
        { symbol: "AAA", isin: "INE000A00001", quantity: 10 },
        { symbol: "BBB", isin: "INE000B00002", quantity: 100 },
      ],
      watch: [star("CCC", "INE000C00003")],
      held_as_of: "2026-12-02",
      ...over,
    });

  it("calls Sell, Trim and Buy for the stocks held or watched, and never for a stock the owner has not picked", () => {
    const { calls, line } = todayCalls(list, mine());
    expect(calls.map((c) => [c.symbol, c.action, c.held])).toEqual([
      ["AAA", "sell", true],
      ["BBB", "trim", true],
      ["CCC", "buy", false],
    ]);
    expect(calls[0]).toMatchObject({
      name: "AAA Mills",
      price: 79,
      prev_close: 99,
      price_on: "2026-12-03",
    });
    expect(calls[0]?.why[0]?.en).toContain("at or below our stop");
    expect(line.kind).toBe("act");
  });

  it("leaves out a stock that is hidden for a while, and a Buy when no money is left", () => {
    const hidden = {
      symbol: "AAA",
      isin: "INE000A00001",
      until: "2999-01-01T00:00:00+05:30",
      created_at: "2026-11-01T10:00:00+05:30",
    };
    expect(todayCalls(list, mine({ not_now: [hidden] })).calls.map((c) => c.symbol)).toEqual([
      "BBB",
      "CCC",
    ]);
    expect(todayCalls(list, mine({ money_left: 0 })).calls.map((c) => c.symbol)).toEqual([
      "AAA",
      "BBB",
    ]);
  });

  it("carries Keep and Closest to a buy beside the calls, with the stock's own price and name", () => {
    const l = [
      ...list,
      stock("EEE", "INE000E00005", { verdict: "Watch", chance: 0.55 }),
      stock("FFF", "INE000F00006", { verdict: "Hold", chance: 0.5 }),
    ];
    const who = mine({
      money_left: 0,
      held: [
        { symbol: "AAA", isin: "INE000A00001", quantity: 10 },
        { symbol: "FFF", isin: "INE000F00006", quantity: 1 },
        { symbol: "BBB", isin: "INE000B00002", quantity: 1 },
      ],
      watch: [star("CCC", "INE000C00003"), star("EEE", "INE000E00005")],
    });
    const v = todayView({ body: { sections: { stocks: { stocks: l } } } } as never, who);
    expect(v.calls.map((c) => c.action)).toEqual(["sell"]);
    expect(v.keeps.map((c) => [c.symbol, c.action, c.held])).toEqual([
      ["BBB", "keep", true], // weakest chance first (0.45, then 0.5)
      ["FFF", "keep", true],
    ]);
    expect(v.closest.map((c) => [c.symbol, c.name, c.action, c.held])).toEqual([
      ["CCC", "CCC Mills", "closest", false],
      ["EEE", "EEE Mills", "closest", false],
    ]);
  });

  it("says Nothing to do today for an owner with nothing picked, and skips a stock with no call", () => {
    expect(todayCalls(list, owner()).line.kind).toBe("nothing");
    const noCall = [stock("EEE", "INE000E00005", { verdict: null, chance: null, stop_at: null })];
    const calls = todayCalls(noCall, owner({ watch: [star("EEE", "INE000E00005")] }));
    expect(calls.calls).toEqual([]);
  });
});

describe("the filings on Today", () => {
  const filing = (id: string, isin: string): EventRow => ({
    id,
    isin,
    source: "nse",
    kind: "orders",
    headline: id,
    summary: "",
    url: "",
    disclosed_at: "2026-12-03T10:00:00+05:30",
  });
  it("keeps the filings that touch a held or watched stock, in the order the screen gives them", () => {
    const list = [
      stock("AAA", "INE000A00001"),
      stock("CCC", "INE000C00003"),
      stock("DDD", "INE000D00004"),
    ];
    const ours = ourEvents(
      [filing("e1", "INE000D00004"), filing("e2", "INE000A00001"), filing("e3", "INE000C00003")],
      list,
      owner({
        held: [{ symbol: "AAA", isin: "INE000A00001", quantity: 1 }],
        watch: [star("CCC", "INE000C00003")],
      }),
    );
    expect(ours.map((e) => e.id)).toEqual(["e2", "e3"]);
  });
});

describe("what Today says for one owner", () => {
  const screen = (): TodayScreen => ({
    key: "today",
    as_of: "2026-12-03",
    built_at: "2026-12-03T20:00:00+05:30",
    hash: "a".repeat(64),
    body: {
      version: 1,
      sections: {
        stocks: {
          as_of: "2026-12-03",
          stocks: [stock("AAA", "INE000A00001", { price: 79, stop_at: 80 })],
        },
        events: {
          as_of: "2026-12-03",
          since: "2026-12-01",
          missing_sources: [],
          events: [
            {
              id: "e1",
              isin: "INE000A00001",
              source: "nse",
              kind: "orders",
              headline: "AAA wins an order",
              summary: "",
              url: "",
              disclosed_at: "2026-12-03T10:00:00+05:30",
            },
          ],
        },
        indices: {
          as_of: "2026-12-03",
          missing_days: [],
          breadth: { advances: 1, declines: 1, unchanged: 0 },
          indices: [
            {
              name: "Nifty 50",
              close: 25648.5,
              change_pct: 1.33,
              pe: null,
              pb: null,
              div_yield: null,
            },
          ],
        },
      },
    },
  });

  it("joins the calls, the filings, the market line and the holdings day", () => {
    const view = todayView(
      screen(),
      owner({
        held: [{ symbol: "AAA", isin: "INE000A00001", quantity: 10 }],
        held_as_of: "2026-12-02",
      }),
    );
    expect(view.calls.map((c) => [c.symbol, c.action])).toEqual([["AAA", "sell"]]);
    expect(view.as_of).toBe("2026-12-03");
    expect(view.holdings_as_of).toBe("2026-12-02");
    expect(view.events.rows.map((e) => e.id)).toEqual(["e1"]);
    expect(view.market?.en).toContain("Nifty 50 closed at 25,648.50");
  });

  it("is calm before any screen is published", () => {
    expect(todayView(null, owner({ held_as_of: "2026-12-02" })).line.kind).toBe("nothing");
  });

  it("is calm for an owner with nothing picked", () => {
    const view = todayView(screen(), owner());
    expect(view.line.kind).toBe("nothing");
    expect(view.calls).toEqual([]);
    expect(view.as_of).toBeNull();
    expect(view.events.rows).toEqual([]);
  });
});

describe("the changed-call mark (R29)", () => {
  it("is the row's change with the call it moved to, and Today carries it to its rows", () => {
    const moved = stock("AAA", "INE000AAA000", {
      verdict: "Buy",
      chance: 0.62,
      change: { since: "2026-12-02", from_verdict: "Hold", from_chance: 0.5 },
    });
    expect(listChange(moved)).toEqual({
      since: "2026-12-02",
      from_verdict: "Hold",
      verdict: "Buy",
      from_chance: 0.5,
      chance: 0.62,
    });
    expect(listChange(stock("BBB", "INE000BBB000"))).toBeNull();
  });
});
