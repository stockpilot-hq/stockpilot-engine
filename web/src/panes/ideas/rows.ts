// Turns the ideas payload's columns into the rows the Ideas list and its screener table draw. Pure, so it is tested without a screen.
import type { IdeasRanking } from "@stockpilot/contract";
import type { StockView } from "../_kit/types";

/** One ranked stock: the shared list row (no call, no verdict) with the three momentum figures the table sorts on, in percent. */
export type IdeaRow = StockView & { m6: number | null; m12: number | null; gap: number | null };

/** Every ranked stock in rank order (the payload's order); `rank` is the place in it, from 1. */
export function ideaRows(r: IdeasRanking): IdeaRow[] {
  const t = r.table;
  return t.symbol.map((symbol, i) => {
    const day = t.day[i] ?? null;
    const close = t.close[i] ?? 0;
    return {
      id: symbol,
      name: t.name[i] ?? symbol,
      symbol,
      sector: r.sectors[t.sector[i] ?? -1] ?? "",
      exchange: "NSE",
      verdict: null,
      strength: null,
      noCall: true,
      rank: i + 1,
      price: close,
      prev: day === null ? null : close / (1 + day / 100),
      priceOn: r.as_of,
      spark: [],
      m6: t.m6[i] ?? null,
      m12: t.m12[i] ?? null,
      gap: t.gap[i] ?? null,
    };
  });
}
