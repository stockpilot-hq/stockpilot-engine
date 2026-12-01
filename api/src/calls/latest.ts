// The one place a stock's current call is decided (v3.1 S4: one stock, one verdict, on every screen).
// Source: the night's `calls_runs` parts, which hold a call for every stock; the `calls` table only keeps what was shown
// (held, watched, the day's top list), so it can hold an older day and says something else. The table is read as well, for
// the history, and until parts are published (brief D10). On the same call id the part wins.
// Rule: the newest day; on that day the NSE call (the BSE one only when there is no NSE call); every horizon is kept,
// and `currentCall` takes the shortest.
import { type CallRow, type CallView, confidenceLine } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { inChunks } from "../db/chunk";
import { readStocks } from "../publish/read";

type Raw = Omit<CallRow, "limited"> & { limited: number | boolean };
export type CallRows = Raw[];
export const CALL_COLUMNS =
  "id, symbol, exchange, made_on, verdict, chance, horizon_days, base_cases, base_rate, sell_line, buy_line, could_rise_to, would_buy_at, sell_at_once_at, limited, sentences_json, similar_n, similar_beat, model_version";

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

/** Every stored call of these stocks, newest first (the table), with the night's parts laid over them. */
export async function callHistory(ctx: Ctx, symbols: string[], limit = 200): Promise<CallView[]> {
  const list = [...new Set(symbols)];
  if (!list.length) return [];
  const stored = await inChunks(list, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select ${CALL_COLUMNS} from calls where symbol in (${marks}) order by made_on desc, horizon_days limit ${limit}`,
      )
      .bind(...part)
      .all()) as { results: Raw[] };
    return r.results;
  });
  const parts = await readStocks<Raw>(ctx, "calls_runs", list);
  const byId = new Map<string, Raw>();
  for (const r of stored) byId.set(r.id, r);
  for (const r of parts) byId.set(r.id, r);
  return [...byId.values()]
    .sort(
      (a, b) =>
        (a.made_on < b.made_on ? 1 : a.made_on > b.made_on ? -1 : 0) ||
        a.horizon_days - b.horizon_days,
    )
    .map(callView);
}

/** The current call (all its horizons) of each stock, by symbol. Reads only each stock's newest stored day. */
export async function latestCalls(ctx: Ctx, symbols: string[]): Promise<Map<string, CallView[]>> {
  return latestCallsFrom(ctx, symbols, await readCallParts(ctx, symbols));
}

/** The first wave of `latestCalls`: the night's parts of these stocks. A screen that reads several things at once starts
 * this with them, then hands the rows to `latestCallsFrom`. */
export const readCallParts = (ctx: Ctx, symbols: string[]): Promise<CallRows> =>
  symbols.length ? readStocks<Raw>(ctx, "calls_runs", [...new Set(symbols)]) : Promise.resolve([]);

/** The second wave: the stored table for the stocks the parts do not cover, laid under the parts. */
export async function latestCallsFrom(
  ctx: Ctx,
  symbols: string[],
  parts: CallRows,
): Promise<Map<string, CallView[]>> {
  const list = [...new Set(symbols)];
  const out = new Map<string, CallView[]>();
  if (!list.length) return out;
  // The parts hold every stock's call and cost a slice read. The table (a join over every stored day) is read
  // only for stocks the parts do not cover, which is every stock until the first night's parts are published (D10).
  const covered = new Set(parts.map((r) => r.symbol));
  const rest = list.filter((s) => !covered.has(s));
  const stored = await inChunks(rest, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select ${CALL_COLUMNS.split(", ")
          .map((x) => `c.${x}`)
          .join(
            ", ",
          )} from calls c join (select exchange, symbol, max(made_on) as m from calls where symbol in (${marks}) group by exchange, symbol) l on l.exchange = c.exchange and l.symbol = c.symbol and l.m = c.made_on order by c.symbol, c.horizon_days`,
      )
      .bind(...part)
      .all()) as { results: Raw[] };
    return r.results;
  });
  const byId = new Map<string, Raw>();
  for (const r of stored) byId.set(r.id, r);
  for (const r of parts) byId.set(r.id, r);
  const bySymbol = new Map<string, Raw[]>();
  for (const r of byId.values()) bySymbol.set(r.symbol, [...(bySymbol.get(r.symbol) ?? []), r]);
  for (const [symbol, rows] of bySymbol) out.set(symbol, currentCalls(rows).map(callView));
  return out;
}
