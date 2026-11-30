// The facts route reads the `facts` Parts through the read module (spec 293, ticket 303); nothing is published as rows.
import type { FactsRow } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { publishPartsTo, stockParts } from "../previewseed/parts";
import { makeApp } from "../testkit";

const row = (n: number): FactsRow => ({
  id: `NSE:S${n}`,
  symbol: `S${n}`,
  exchange: "NSE",
  name: `Stock ${n}`,
  sector: "Sector",
  as_of: "2026-11-28",
  pe: 20,
  pe_sector: 25,
  pb: 3,
  dividend_yield_pct: 1,
  market_cap_cr: 5000,
  sales_growth_yoy_pct: 10,
  profit_growth_yoy_pct: 12,
  roe_pct: 15,
  roce_pct: 18,
  debt_to_equity: 0.2,
  promoter_pct: 50,
  pledge_pct: 0,
  sentences_json:
    '[{"key":"pe","en":"Priced at 20 times a year\'s profit.","bn":"এক বছরের লাভের ২০ গুণ দামে চলছে।"}]',
  figures_json: '[{"metric":"sales","value":1200,"period":"2026-03-31","source":"nse"}]',
  similar_json: "[]",
  not_available: "",
});

type Facts = {
  as_of: string | null;
  facts: null | {
    symbol: string;
    pe_sector: number;
    sentences: { bn: string }[];
    figures: { source: string }[];
  };
};

describe("facts route", () => {
  it("answers facts null before any run", async () => {
    const { app } = await makeApp();
    const r = (await (await app.request("/api/facts/S1")).json()) as Facts;
    expect(r.facts).toBeNull();
  });

  it("gives one stock's metrics, sentences and raw figures from the Parts, null for an unknown stock", async () => {
    const t = await makeApp();
    await t.app.request("/api/ping");
    const rows = Array.from({ length: 120 }, (_, i) => row(i + 1));
    await publishPartsTo(t.db, "facts", "f1", stockParts(rows, "2026-11-28"), {
      asOf: "2026-11-28",
      rows: rows.length,
    });
    const r = (await (await t.app.request("/api/facts/s7")).json()) as Facts;
    expect(r.as_of).toBe("2026-11-28");
    expect(r.facts?.symbol).toBe("S7");
    expect(r.facts?.pe_sector).toBe(25);
    expect(r.facts?.sentences[0]?.bn).toMatch(/[ঀ-৿]/);
    expect(r.facts?.figures[0]?.source).toBe("nse");
    const none = (await (await t.app.request("/api/facts/NOPE")).json()) as Facts;
    expect(none.facts).toBeNull();
    expect(none.as_of).toBe("2026-11-28");
  });
});
