import { describe, expect, it } from "vitest";
import { PAYLOAD_KEYS } from "./envelope";
import { PAYLOAD_SECTIONS } from "./sections";
import { STOCK_SECTIONS } from "./stock-sections";

describe("the section registry (ADR 0026 C1)", () => {
  it("holds a schema for every section of every payload and of a stock, keyed `payload.section`", () => {
    expect(Object.keys(PAYLOAD_SECTIONS).sort()).toEqual(
      [
        "events.events",
        "ideas.ranking",
        "market.flows",
        "market.indices",
        "market.movers",
        "market.news",
        "market.sector",
        "record.scores",
        "search.rows",
        "today.events",
        "today.indices",
        "today.news",
        "today.stocks",
        "watchlist.stocks",
        ...STOCK_SECTIONS.map((s) => `stock.${s}`),
      ].sort(),
    );
  });
  it("market.indices carries a trend per index and the 52-week counts, and still reads a body made before them", () => {
    const ix = {
      name: "Nifty 50",
      close: 25000,
      change_pct: 0.5,
      pe: null,
      pb: null,
      div_yield: null,
    };
    const base = {
      as_of: "2026-12-03",
      missing_days: [],
      breadth: { advances: 1, declines: 1, unchanged: 0 },
    };
    const now = PAYLOAD_SECTIONS["market.indices"].parse({
      ...base,
      week52: { highs: 12, lows: 3 },
      indices: [{ ...ix, trend: [24900, 25000] }],
    });
    expect(now.week52).toEqual({ highs: 12, lows: 3 });
    expect(now.indices[0]?.trend).toEqual([24900, 25000]);
    const before = PAYLOAD_SECTIONS["market.indices"].parse({ ...base, indices: [ix] });
    expect(before.week52).toBeNull();
    expect(before.indices[0]?.trend).toEqual([]);
  });
  it("stock.numbers carries the ratios (#549) and still reads a body stored before them", () => {
    const base = {
      as_of: "2026-12-03",
      symbol: "AAA",
      market_cap_cr: 5000,
      week52: { low: 80, high: 120 },
      stale: false,
    };
    const section = PAYLOAD_SECTIONS["stock.numbers"];
    const before = section.parse(base) as Record<string, unknown>;
    expect(before.pb ?? null).toBeNull();
    const now = section.parse({
      ...base,
      pb: 3.2,
      book_value: 50,
      profit_margin_pct: 8.4,
      operating_margin_pct: 17.3,
      debt_to_equity: 0.41,
      dividend_yield_pct: null,
      filings_as_of: "2026-11-14",
    }) as Record<string, unknown>;
    expect(now).toMatchObject({ pb: 3.2, debt_to_equity: 0.41, dividend_yield_pct: null });
  });
  it("names only payloads the contract knows", () => {
    for (const k of Object.keys(PAYLOAD_SECTIONS)) {
      const key = k.split(".")[0];
      expect([...PAYLOAD_KEYS, "stock"]).toContain(key);
    }
  });
});
