// The list row: one adapter from every contract stock shape (list row, Today call, idea, named stock) to the row the kit draws, and one
// call word for the same verdict on every list (#669).
import {
  ideaCandidate,
  stockListRow,
  type TodayCall,
  type TodayListed,
} from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { listRow } from "./rowof";

const listed = stockListRow("AAA", {
  sector: "Textiles",
  price: 100,
  prev_close: 99,
  price_on: "2026-12-03",
  delivery_pct: 40,
  rank: 3,
  verdict: "Hold",
  chance: 0.5,
  up_at: 120,
  down_at: 90,
  call_on: "2026-12-03",
});

const call = (over: Partial<TodayCall | TodayListed> = {}): TodayCall | TodayListed => ({
  symbol: "AAA",
  isin: "INE000AAA000",
  name: "AAA Mills",
  sector: "Textiles",
  action: "keep",
  verdict: "Hold",
  chance: 0.5,
  held: true,
  price: 100,
  prev_close: 99,
  price_on: "2026-12-03",
  delivery_pct: 40,
  rank: 3,
  up_at: 120,
  down_at: 90,
  why: [{ en: "Kept.", bn: "ক" }],
  ...over,
});

describe("a list row", () => {
  it("is drawn whole from a shared-list row, its call word the Shown call's", () => {
    expect(listRow({ kind: "list", row: listed })).toMatchObject({
      id: "AAA",
      symbol: "AAA",
      isin: listed.isin,
      name: "AAA Mills",
      sector: "Textiles",
      exchange: "NSE",
      verdict: "keep",
      strength: 50,
      price: 100,
      prev: 99,
      priceOn: "2026-12-03",
      delivery: 40,
      rank: 3,
      levels: { up_at: 120, down_at: 90 },
    });
  });

  it("wears a portfolio rule's word over the call's own, and none with no view", () => {
    expect(listRow({ kind: "list", row: listed, rule: { rule: "Trim" } }).verdict).toBe("trim");
    expect(listRow({ kind: "list", row: listed, rule: { rule: "Sell" } }).verdict).toBe("sell");
    const none = listRow({
      kind: "list",
      row: { ...listed, verdict: "No view yet", chance: null },
    });
    expect(none).toMatchObject({ verdict: null, strength: null });
  });

  it("marks a stock too thinly traded to forecast, and no other with no view", () => {
    const thin = listRow({
      kind: "list",
      row: { ...listed, verdict: "No view yet", chance: null, thin: true },
    });
    expect(thin).toMatchObject({ verdict: null, strength: null, thin: true });
    const plain = listRow({
      kind: "list",
      row: { ...listed, verdict: "No view yet", chance: null },
    });
    expect(plain.thin).toBe(false);
    expect(listRow({ kind: "list", row: listed }).thin).toBe(false);
  });

  it("copes with a shared-list row that holds no sector, previous close, delivery, rank or levels", () => {
    const bare = listRow({
      kind: "list",
      row: stockListRow("BBB", { prev_close: null, up_at: undefined, down_at: undefined }),
    });
    expect(bare).toMatchObject({
      sector: "",
      prev: null,
      delivery: null,
      rank: null,
      verdict: null,
      strength: null,
      change: null,
    });
  });

  it("is drawn from a Today call with its ISIN, sector, delivery and rank kept", () => {
    expect(listRow({ kind: "call", call: call() })).toMatchObject({
      id: "AAA",
      isin: "INE000AAA000",
      sector: "Textiles",
      verdict: "keep",
      strength: 50,
      price: 100,
      prev: 99,
      priceOn: "2026-12-03",
      delivery: 40,
      rank: 3,
      levels: { up_at: 120, down_at: 90 },
    });
  });

  it("wears a Today call's action as the rule's word, and draws no chip for a stock with no view", () => {
    expect(listRow({ kind: "call", call: call({ action: "sell" }) }).verdict).toBe("sell");
    expect(listRow({ kind: "call", call: call({ action: "trim" }) }).verdict).toBe("trim");
    expect(listRow({ kind: "call", call: call({ action: "buy" }) }).verdict).toBe("buy");
    const none = call({ action: "closest", verdict: "No view yet", chance: null });
    expect(listRow({ kind: "call", call: none })).toMatchObject({ verdict: null, strength: null });
  });

  it("copes with a Today call that holds no previous close, delivery, rank or sector", () => {
    const sparse = call({ prev_close: null, delivery_pct: null, rank: null, sector: null });
    expect(listRow({ kind: "call", call: sparse })).toMatchObject({
      sector: "",
      prev: null,
      delivery: null,
      rank: null,
    });
  });

  it("is drawn from an idea at its place among the ideas, with the exact previous close and no call", () => {
    const idea = ideaCandidate(1, { close: 101, prev_close: 98.35, sector: "Power" });
    expect(listRow({ kind: "idea", idea, place: 4, asOf: "2026-12-03" })).toMatchObject({
      id: "S1",
      isin: idea.isin,
      sector: "Power",
      verdict: null,
      strength: null,
      noCall: true,
      rank: 4,
      price: 101,
      prev: 98.35,
      priceOn: "2026-12-03",
    });
  });

  it("copes with an idea that has no previous close or price day", () => {
    const idea = ideaCandidate(2, { prev_close: null });
    expect(listRow({ kind: "idea", idea, place: 1, asOf: null })).toMatchObject({
      prev: null,
      priceOn: null,
    });
  });

  it("is drawn from its name alone, with no price: Live price fills it", () => {
    expect(listRow({ kind: "named", symbol: "CCC", name: "CCC Mills" })).toMatchObject({
      id: "CCC",
      symbol: "CCC",
      name: "CCC Mills",
      verdict: null,
      strength: null,
      price: null,
      prev: null,
      priceOn: null,
      delivery: null,
      rank: null,
    });
  });

  it("says one word for one verdict on every list that has a call", () => {
    for (const verdict of ["Buy", "Watch", "Hold", "Weak", "Sell"] as const) {
      const fromList = listRow({ kind: "list", row: { ...listed, verdict } }).verdict;
      const fromCall = listRow({ kind: "call", call: call({ verdict, action: "keep" }) }).verdict;
      expect(fromCall).toBe(fromList);
      expect(fromList).not.toBeNull();
    }
  });
});
