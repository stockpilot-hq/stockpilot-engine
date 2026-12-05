// The one place a stock's current call is decided (v3.1 S4: one stock, one verdict, on every screen).
// Source: the night's `calls_runs` parts, which hold a call for every stock. Past days are the model store's history
// (ADR 0024), read by the scorecard, not by the Worker.
// Rule: the newest day; on that day the NSE call (the BSE one only when there is no NSE call); every horizon is kept,
// and `currentCall` takes the shortest.
import { type CallRow, type CallView, confidenceLine } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { readStocks } from "../publish/read";

type Raw = Omit<CallRow, "limited"> & { limited: number | boolean };
export const callView = (r: Raw): CallView => ({
  ...r,
  limited: r.limited === 1 || r.limited === true,
  confidence: confidenceLine(r.similar_n, r.similar_beat),
});

/** The newest day's calls of one stock, NSE first; all horizons. Empty when there are none. */
export function currentCalls<T extends { made_on: string; exchange: string; horizon_days: number }>(
  rows: T[],
): T[] {
  const day = rows.reduce((m, r) => (r.made_on > m ? r.made_on : m), "");
  const onDay = rows.filter((r) => r.made_on === day);
  const exchange = onDay.some((r) => r.exchange === "NSE") ? "NSE" : onDay[0]?.exchange;
  return onDay
    .filter((r) => r.exchange === exchange)
    .sort((a, b) => a.horizon_days - b.horizon_days);
}

/** The one call a screen shows for a stock: the current day's shortest horizon. */
export const currentCall = <T extends { made_on: string; exchange: string; horizon_days: number }>(
  rows: T[],
): T | null => currentCalls(rows)[0] ?? null;

/** Every call of these stocks in the night's parts, newest first. Older days live in the model store's history (ADR 0024). */
export async function callHistory(ctx: Ctx, symbols: string[]): Promise<CallView[]> {
  const list = [...new Set(symbols)];
  if (!list.length) return [];
  const parts = await readStocks<Raw>(ctx, "calls_runs", list);
  return [...new Map(parts.map((r) => [r.id, r])).values()]
    .sort(
      (a, b) =>
        (a.made_on < b.made_on ? 1 : a.made_on > b.made_on ? -1 : 0) ||
        a.horizon_days - b.horizon_days,
    )
    .map(callView);
}

/** The current call (all its horizons) of each stock, by symbol. */
export async function latestCalls(ctx: Ctx, symbols: string[]): Promise<Map<string, CallView[]>> {
  return latestCallsFrom(await readCallParts(ctx, symbols));
}

/** The night's parts of these stocks. A screen that reads several things at once starts this with them, then hands the rows to
 * `latestCallsFrom`. */
export const readCallParts = (ctx: Ctx, symbols: string[]): Promise<Raw[]> =>
  symbols.length ? readStocks<Raw>(ctx, "calls_runs", [...new Set(symbols)]) : Promise.resolve([]);

/** The current call of each stock the parts cover, by symbol. */
export function latestCallsFrom(parts: Raw[]): Map<string, CallView[]> {
  const bySymbol = new Map<string, Raw[]>();
  for (const r of new Map(parts.map((r) => [r.id, r])).values())
    bySymbol.set(r.symbol, [...(bySymbol.get(r.symbol) ?? []), r]);
  return new Map([...bySymbol].map(([symbol, rows]) => [symbol, currentCalls(rows).map(callView)]));
}
