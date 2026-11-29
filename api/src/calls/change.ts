// What changed in a stock's call: the latest 3-month call against the one before it (R29). One read per 90 stocks,
// and only a change made in the last CHANGE_DAYS days is shown, so a mark does not live forever.
import { type CallChange, CHANGE_DAYS, callChange, type Verdict } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { inChunks } from "../db/chunk";

type Row = { symbol: string; made_on: string; verdict: Verdict; chance: number | null; rn: number };

export async function changesOf(ctx: Ctx, symbols: string[]): Promise<Map<string, CallChange>> {
  const out = new Map<string, CallChange>();
  const list = [...new Set(symbols)];
  if (!list.length) return out;
  const oldest = new Date(ctx.now().getTime() - CHANGE_DAYS * 86400_000).toISOString().slice(0, 10);
  const rows = await inChunks(list, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select symbol, made_on, verdict, chance, rn from (select symbol, made_on, verdict, chance, row_number() over (partition by exchange, symbol order by made_on desc) as rn from calls where horizon_days = 63 and symbol in (${marks})) where rn <= 2`,
      )
      .bind(...part)
      .all()) as { results: Row[] };
    return r.results;
  });
  const cur = new Map<string, Row>();
  const prev = new Map<string, Row>();
  for (const r of rows) (r.rn === 1 ? cur : prev).set(r.symbol, r);
  for (const [symbol, c] of cur) {
    if (c.made_on < oldest) continue;
    const ch = callChange(prev.get(symbol), c);
    if (ch) out.set(symbol, ch);
  }
  return out;
}
