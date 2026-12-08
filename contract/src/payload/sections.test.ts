import { describe, expect, it } from "vitest";
import { PAYLOAD_KEYS, PAYLOAD_SECTIONS, STOCK_SECTIONS } from "./payload";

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
  it("names only payloads the contract knows", () => {
    for (const k of Object.keys(PAYLOAD_SECTIONS)) {
      const key = k.split(".")[0];
      expect([...PAYLOAD_KEYS, "stock"]).toContain(key);
    }
  });
});
