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
  it("names only payloads the contract knows", () => {
    for (const k of Object.keys(PAYLOAD_SECTIONS)) {
      const key = k.split(".")[0];
      expect([...PAYLOAD_KEYS, "stock"]).toContain(key);
    }
  });
});
