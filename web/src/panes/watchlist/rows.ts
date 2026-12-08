// Turns the shared stock list and the owner's watchlist into the rows the list page draws. Pure, so it is tested without a screen.
import { type OwnerData, ruleCalls, type StockListRow, stockIndex } from "@stockpilot/contract";
import { dayMove } from "../../format";
import { bareView, rowOf } from "../_kit/rowof";
import { verdictOf } from "../_kit/stockbits";
import type { StockView } from "../_kit/types";

/** The watched stocks, in the order they were saved (the page sorts them: `sortRows`). `added` is the day each was added, by row id. */
export function watchedRows(list: readonly StockListRow[], owner: OwnerData) {
  const added = new Map<string, string>();
  const stocks = stockIndex(list);
  const rules = ruleCalls(list, owner);
  const rows = owner.watch
    .filter((w) => w.kind === "stock")
    .map((w) => {
      const s = stocks.find({ symbol: w.id, isin: w.isin });
      const base = s ? rowOf(s) : bareView(w.id, w.name ?? w.id);
      // One word with the stock's pane: where a portfolio rule acts on a held stock, its word is the row's.
      const rule = s ? rules.get(s.symbol) : undefined;
      const row = rule ? { ...base, verdict: verdictOf(rule.word) } : base;
      added.set(row.id, w.added_at.slice(0, 10));
      return row;
    });
  return { rows, added };
}

export const SORTS = ["az", "move", "forecast", "added"] as const;
export type Sort = (typeof SORTS)[number];

/** The stocks in the order a sort asks, a stock the sort has no value for after the rest; A-Z breaks every tie. `added` is the
 *  day each was added, by row id (`watchedRows`). */
export function sortRows(
  rows: readonly StockView[],
  sort: Sort,
  added: ReadonlyMap<string, string>,
) {
  const key = (s: StockView): number | string | null =>
    sort === "move"
      ? dayMove(s.price, s.prev)
      : sort === "forecast"
        ? s.strength
        : sort === "added"
          ? (added.get(s.id) ?? null)
          : null;
  const byName = (a: StockView, b: StockView) => a.name.localeCompare(b.name);
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    return x === y ? byName(a, b) : x > y ? -1 : 1;
  });
}

export const fundRows = (owner: OwnerData) =>
  owner.watch.filter((w) => w.kind === "fund").map((w) => ({ id: w.id, name: w.name ?? w.id }));
