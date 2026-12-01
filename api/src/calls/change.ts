// What changed in a stock's call: the latest 3-month call against the one before it (R29). One read per 90 stocks,
// and only a change made in the last CHANGE_DAYS days is shown, so a mark does not live forever.
import { type CallChange, CHANGE_DAYS, callChange, type Verdict } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { inChunks } from "../db/chunk";

type Row = { symbol: string; made_on: string; verdict: Verdict; chance: number | null; rn: number };

type Brief = { made_on: string; verdict: Verdict; chance: number | null };

/** The two newest stored 3-month calls of each stock. One read per 90 stocks, the reads side by side. It needs no
 * `shown` call, so a screen can start it together with the read of the night's parts. */
export async function storedPairs(ctx: Ctx, symbols: string[]): Promise<Row[]> {
  const list = [...new Set(symbols)];
  return inChunks(list, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select symbol, made_on, verdict, chance, rn from (select symbol, made_on, verdict, chance, row_number() over (partition by exchange, symbol order by made_on desc) as rn from calls where horizon_days = 63 and symbol in (${marks})) where rn <= 2`,
      )
      .bind(...part)
      .all()) as { results: Row[] };
    return r.results;
  });
}

/** `shown` is the call the screen shows for a stock (calls/latest.ts, the night's parts). The stored rows give the call
 * before it: when the shown call is newer than the newest stored one, that one is "before"; else the stored pair is used. */
export function changesFrom(
  ctx: Ctx,
  symbols: string[],
  rows: Row[],
  shown?: Map<string, Brief>,
): Map<string, CallChange> {
  const out = new Map<string, CallChange>();
  const list = [...new Set(symbols)];
  const oldest = new Date(ctx.now().getTime() - CHANGE_DAYS * 86400_000).toISOString().slice(0, 10);
  const cur = new Map<string, Row>();
  const prev = new Map<string, Row>();
  for (const r of rows) (r.rn === 1 ? cur : prev).set(r.symbol, r);
  for (const symbol of list) {
    let c: Brief | undefined = cur.get(symbol);
    let p: Brief | undefined = prev.get(symbol);
    const s = shown?.get(symbol);
    if (s && (!c || s.made_on > c.made_on)) {
      p = c;
      c = s;
    } else if (s && s.made_on === c?.made_on) c = s;
    if (!c || c.made_on < oldest) continue;
    const ch = callChange(p, c);
    if (ch) out.set(symbol, ch);
  }
  return out;
}

export async function changesOf(
  ctx: Ctx,
  symbols: string[],
  shown?: Map<string, Brief>,
): Promise<Map<string, CallChange>> {
  return changesFrom(ctx, symbols, await storedPairs(ctx, symbols), shown);
}
