// List state with no markup: rows in, the visible, ordered and selected rows out; stepping and the address's stock as decisions.
import { describe, expect, it } from "vitest";
import { type ListInput, listState, stepTarget, urlSync } from "./liststate";
import type { StockView } from "./types";

const stock = (n: number, over: Partial<StockView> = {}): StockView => ({
  id: `S${n}`,
  name: `Stock ${n}`,
  symbol: `S${n}`,
  sector: "",
  exchange: "NSE",
  verdict: "buy",
  strength: 50 + n,
  price: 100,
  prev: 100,
  priceOn: "2026-12-03",
  ...over,
});

const input = (rows: StockView[], over: Partial<ListInput> = {}): ListInput => ({
  rows,
  hidden: () => false,
  chips: [],
  chip: "all",
  q: "",
  groupOf: (s) => ({ id: s.verdict ?? "none" }),
  groupOrder: ["buy", "sell"],
  keepOrder: false,
  isOpen: () => true,
  sel: "",
  ...over,
});
const ids = (rows: StockView[]) => rows.map((r) => r.id);

describe("filter", () => {
  it("drops hidden rows (snoozed, never show)", () => {
    const s = listState(input([stock(1), stock(2)], { hidden: (r) => r.id === "S1" }));
    expect(ids(s.visible)).toEqual(["S2"]);
  });
  it("keeps rows that pass the chosen chip, and all of them for `all`", () => {
    const chips = [{ id: "sell", label: "Sell", test: (r: StockView) => r.verdict === "sell" }];
    const rows = [stock(1), stock(2, { verdict: "sell" })];
    expect(ids(listState(input(rows, { chips, chip: "sell" })).visible)).toEqual(["S2"]);
    expect(ids(listState(input(rows, { chips, chip: "all" })).visible)).toEqual(["S1", "S2"]);
  });
});

describe("search", () => {
  it("matches name or symbol, ignoring case", () => {
    const rows = [stock(1, { name: "Alpha Ltd", symbol: "ALP" }), stock(2, { name: "Beta" })];
    expect(ids(listState(input(rows, { q: "alph" })).visible)).toEqual(["S1"]);
    expect(ids(listState(input(rows, { q: "s2" })).visible)).toEqual(["S2"]);
  });
});

describe("order", () => {
  const rows = [
    stock(1, { verdict: "sell", strength: 90 }),
    stock(2, { strength: 10 }),
    stock(3, { strength: 70 }),
  ];
  it("puts groups in the page's order, then the stronger chance first", () => {
    expect(ids(listState(input(rows)).ordered)).toEqual(["S3", "S2", "S1"]);
  });
  it("keeps the rows' own order inside a group with keepOrder", () => {
    expect(ids(listState(input(rows, { keepOrder: true })).ordered)).toEqual(["S2", "S3", "S1"]);
  });
});

describe("selection", () => {
  const rows = [
    stock(1, { strength: 90 }),
    stock(2, { strength: 80 }),
    stock(3, { verdict: "sell" }),
  ];
  it("selects the named row, else the top shown row", () => {
    expect(listState(input(rows, { sel: "S2" })).current?.id).toBe("S2");
    expect(listState(input(rows, { sel: "nope" })).current?.id).toBe("S1");
    expect(listState(input([])).current).toBeUndefined();
  });
  it("leaves a folded group's rows out of `shown`, so selection never lands on them", () => {
    const s = listState(input(rows, { isOpen: (g) => g !== "buy" }));
    expect(ids(s.ordered)).toEqual(["S1", "S2", "S3"]);
    expect(ids(s.shown)).toEqual(["S3"]);
    expect(s.current?.id).toBe("S3");
  });
});

describe("stepping", () => {
  const shown = [stock(1), stock(2), stock(3)];
  it("steps with arrows and j / k, and stops at the ends", () => {
    expect(stepTarget(shown, "S1", "j")).toBe("S2");
    expect(stepTarget(shown, "S1", "ArrowDown")).toBe("S2");
    expect(stepTarget(shown, "S3", "j")).toBe("S3");
    expect(stepTarget(shown, "S1", "k")).toBe("S1");
    expect(stepTarget(shown, "S3", "ArrowUp")).toBe("S2");
  });
  it("starts from the top when nothing is selected, and ignores other keys and empty lists", () => {
    expect(stepTarget(shown, undefined, "j")).toBe("S1");
    expect(stepTarget(shown, "S1", "x")).toBeUndefined();
    expect(stepTarget([], undefined, "j")).toBeUndefined();
  });
});

describe("URL sync", () => {
  const ordered = [stock(1), stock(2)];
  const at = (over: Partial<Parameters<typeof urlSync>[0]>) =>
    urlSync({
      urlSym: "",
      ordered,
      groupOf: (s) => ({ id: s.verdict ?? "none" }),
      applied: "",
      outside: "",
      narrow: false,
      ...over,
    });
  it("clears when the address names no stock", () => {
    expect(at({ applied: "S1" })).toEqual({ kind: "clear" });
  });
  it("selects a listed stock, opens its group, and goes full page only on a narrow screen", () => {
    expect(at({ urlSym: "S2" })).toEqual({
      kind: "select",
      id: "S2",
      group: "buy",
      symbol: "S2",
      full: false,
    });
    expect(at({ urlSym: "S2", narrow: true })).toMatchObject({ kind: "select", full: true });
  });
  it("does nothing for a stock it already applied", () => {
    expect(at({ urlSym: "S2", applied: "S2" })).toEqual({ kind: "none" });
  });
  it("re-selects an applied stock when the pane was showing it from outside the list", () => {
    expect(at({ urlSym: "S2", applied: "S2", outside: "S2" })).toMatchObject({ kind: "select" });
  });
  it("shows a stock the list does not hold beside the list", () => {
    expect(at({ urlSym: "ZZZ", narrow: true })).toEqual({
      kind: "outside",
      symbol: "ZZZ",
      full: true,
    });
  });
  it("waits while the list is empty", () => {
    expect(at({ urlSym: "ZZZ", ordered: [] })).toEqual({ kind: "none" });
  });
});
