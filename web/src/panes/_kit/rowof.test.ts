// The stock a list row draws: one call word everywhere a stock appears (#541), and a bare row that is the same row with nothing known.
import { stockListRow } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { bareView, rowOf } from "./rowof";

const held = stockListRow("AAA", {
  sector: "Textiles",
  price: 100,
  prev_close: 99,
  delivery_pct: 40,
  rank: 3,
  verdict: "Hold",
  chance: 0.5,
  stop_at: 80,
  call_on: "2026-12-03",
});

it("wears the call's own word, or the portfolio rule's word when one acts on the stock", () => {
  expect(rowOf(held).verdict).toBe("keep");
  expect(rowOf(held, { rule: "Trim" }).verdict).toBe("trim");
  expect(rowOf(held, { rule: "Sell" }).verdict).toBe("sell");
  expect(rowOf({ ...held, verdict: "No view yet" }).verdict).toBeNull();
});

it("is the bare row with what the screen knows laid over it", () => {
  const bare = bareView("AAA", "AAA Mills");
  expect(bare).toMatchObject({
    id: "AAA",
    symbol: "AAA",
    name: "AAA Mills",
    verdict: null,
    price: null,
  });
  expect(rowOf(held)).toMatchObject({
    id: "AAA",
    symbol: "AAA",
    exchange: "NSE",
    price: 100,
    strength: 50,
  });
});
