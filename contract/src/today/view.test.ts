// The owner's view of a shared screen: which stocks are watched, held or hidden, joined by ISIN with the symbol as the fallback,
// and what Today says about the stocks that are held or watched. Pure: no screen, no fetch.

import { describe, expect, it } from "vitest";
import { shownCall } from "../calls/shown";
import type { EventRow } from "../screens/events";
import type { TodayScreen } from "../screens/list-screens";
import type { OwnerData } from "../screens/screens";
import { listChange, type StockListRow } from "../screens/stock-list";
import { ourEvents, ownerLens, ruleCalls, ruleWord, todayCalls, todayView } from "./view";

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
  never_show: [],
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

  it("shows one call word for a stock: the portfolio rule's word where one overrides the call, with why, else the call's own", () => {
    const rules = ruleCalls(list, mine());
    const word = (symbol: string) =>
      shownCall({
        verdict: list.find((s) => s.symbol === symbol)?.verdict,
        rule: rules.get(symbol)?.rule,
      }).word;
    expect(word("AAA")).toBe("Sell");
    expect(rules.get("AAA")?.why[0]?.en).toContain("at or below our stop");
    expect(word("BBB")).toBe("Trim");
    expect(rules.get("BBB")?.why[0]?.en).toContain("of what you hold");
    expect(word("CCC")).toBe("Buy");
    expect(word("DDD")).toBe("Buy"); // not picked: the call's own word
    expect(rules.get("DDD")).toBeUndefined();
    expect(word("ZZZ")).toBeNull();
    expect(shownCall({ verdict: null }).hasView).toBe(false);
  });

  it("says the same word on a Today row as in the stock's pane, for every kind of row (#541)", () => {
    const all = [
      ...list,
      stock("FFF", "INE000F00006", { verdict: "Watch", chance: 0.5 }),
      stock("GGG", "INE000G00007", { verdict: "No view yet", chance: null }),
    ];
    const o = mine({ watch: [star("CCC", "INE000C00003"), star("FFF", "INE000F00006")] });
    const t = todayCalls(all, o);
    const rows = [...t.calls, ...t.keeps, ...t.closest, ...t.two_views];
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const r of rows)
      expect(shownCall({ verdict: r.verdict, rule: ruleWord(r.action) }).word).toBe(
        shownCall({
          verdict: all.find((s) => s.symbol === r.symbol)?.verdict,
          rule: ruleCalls(all, o).get(r.symbol)?.rule,
        }).word,
      );
    expect(ruleWord("trim")).toBe("Trim");
    expect(ruleWord("keep")).toBeNull();
    expect(ruleWord("closest")).toBeNull();
    expect(ruleWord(null)).toBeNull();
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

  it("leaves out a stock the owner chose Never show for, even one watched or held", () => {
    const never = [
      { symbol: "AAA", isin: "INE000A00001", created_at: "2026-11-01T10:00:00+05:30" },
    ];
    const t = todayCalls(list, mine({ never_show: never }));
    expect([...t.calls, ...t.keeps, ...t.closest].map((c) => c.symbol)).not.toContain("AAA");
    expect(t.calls.map((c) => c.symbol)).toEqual(["BBB", "CCC"]);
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
          week52: null,
          indices: [
            {
              name: "Nifty 50",
              close: 25648.5,
              change_pct: 1.33,
              pe: null,
              pb: null,
              div_yield: null,
              trend: [],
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

describe("two views on Today (#459)", () => {
  const view = (call: "buy" | "watch" | "avoid", two = true) => ({
    on: "2026-12-03",
    call,
    chance_pct: 65,
    two_views: two,
  });
  const list = [
    stock("AAA", "INE000A00001", { price: 79, stop_at: 80, verdict: "Hold" }), // held, a Sell on its stop
    stock("BBB", "INE000B00002", { verdict: "Hold", chance: 0.5, model_view: view("avoid") }), // held, nothing to do, but two views
    stock("CCC", "INE000C00003", { verdict: "Buy", chance: 0.62 }), // watched, a Buy
    stock("DDD", "INE000D00004", { verdict: "Buy", chance: 0.7, model_view: view("avoid") }), // watched, a Buy with two views
    stock("EEE", "INE000E00005", { verdict: "Weak", chance: 0.3, model_view: view("buy") }), // watched, not on Today at all but for two views
    stock("FFF", "INE000F00006", {
      verdict: "Hold",
      chance: 0.5,
      model_view: view("watch", false),
    }), // watched, the views agree
    stock("GGG", "INE000G00007", { verdict: "Weak", chance: 0.3, model_view: view("buy") }), // not picked
  ];
  const who = owner({
    held: [
      { symbol: "AAA", isin: "INE000A00001", quantity: 100 },
      { symbol: "BBB", isin: "INE000B00002", quantity: 1 },
    ],
    watch: ["CCC", "DDD", "EEE", "FFF"].map((s) =>
      star(s, list.find((x) => x.symbol === s)?.isin ?? null),
    ),
  });
  const v = () => todayCalls(list, who);

  it("carries the levels that change a stock's view onto its row, for the live price to be compared with", () => {
    const withLevels = [
      stock("AAA", "INE000A00001", {
        verdict: "Hold",
        stop_at: 80,
        price: 79,
        up_at: 120,
        down_at: 70,
      }),
    ];
    const [call] = todayCalls(
      withLevels,
      owner({ held: [{ symbol: "AAA", isin: "INE000A00001", quantity: 5 }] }),
    ).calls;
    expect([call?.up_at, call?.down_at]).toEqual([120, 70]);
  });

  it("raises a picked stock whose two views disagree into its own group, ahead of Keep and Closest to a buy", () => {
    expect(v().two_views.map((c) => [c.symbol, c.action, c.held])).toEqual([
      ["BBB", "two_views", true], // held first, then by symbol
      ["EEE", "two_views", false],
    ]);
    expect(v().keeps.map((c) => c.symbol)).toEqual([]);
    expect(v().closest.map((c) => c.symbol)).toEqual(["FFF"]);
  });

  it("leaves a stock that is already a call in its action group, marked, and raises it above the group's other calls", () => {
    expect(v().calls.map((c) => [c.symbol, c.action, c.model_view?.call ?? null])).toEqual([
      ["AAA", "sell", null],
      ["DDD", "buy", "avoid"], // best chance first would put DDD first anyway: the mark is what raises it
      ["CCC", "buy", null],
    ]);
  });

  it("raises a marked call above an unmarked one with a better chance", () => {
    const l = [
      stock("CCC", "INE000C00003", { verdict: "Buy", chance: 0.8 }),
      stock("DDD", "INE000D00004", { verdict: "Buy", chance: 0.6, model_view: view("avoid") }),
    ];
    const w = owner({ watch: [star("CCC", "INE000C00003"), star("DDD", "INE000D00004")] });
    expect(todayCalls(l, w).calls.map((c) => c.symbol)).toEqual(["DDD", "CCC"]);
  });

  it("never touches the headline: two views are not an action", () => {
    const only = list.filter((s) => s.symbol === "EEE");
    const t = todayCalls(only, owner({ watch: [star("EEE", "INE000E00005")] }));
    expect(t.line.kind).toBe("nothing");
    expect(t.two_views).toHaveLength(1);
  });

  it("leaves out a two-views stock the owner hid, and Today's response carries the group", () => {
    const hidden = {
      symbol: "EEE",
      isin: "INE000E00005",
      until: "2999-01-01T00:00:00+05:30",
      created_at: "2026-11-01T10:00:00+05:30",
    };
    expect(todayCalls(list, { ...who, not_now: [hidden] }).two_views.map((c) => c.symbol)).toEqual([
      "BBB",
    ]);
    const response = todayView({ body: { sections: { stocks: { stocks: list } } } } as never, who);
    expect(response.two_views.map((c) => c.symbol)).toEqual(["BBB", "EEE"]);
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
