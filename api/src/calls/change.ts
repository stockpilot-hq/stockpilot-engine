// What changed in a stock's call: the latest 3-month call against the one before it (R29). One read per 90 stocks,
// and only a change made in the last CHANGE_DAYS days is shown, so a mark does not live forever.
import { type CallChange, CHANGE_DAYS, callChange, type Verdict } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { inChunks } from "../db/chunk";

type Row = { symbol: string; made_on: string; verdict: Verdict; chance: number | null; rn: number };

type Brief = { made_on: string; verdict: Verdict; chance: number | null };

/** `shown` is the call the screen shows for a stock (calls/latest.ts, the night's parts). The stored rows give the call
 * before it: when the shown call is newer than the newest stored one, that one is "before"; else the stored pair is used.
 * `shown` may still be on its way: the stored rows are read while it is, and the two meet after. */
export async function changesOf(
  ctx: Ctx,
  symbols: string[],
  shown?: Map<string, Brief> | Promise<Map<string, Brief>>,
): Promise<Map<string, CallChange>> {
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
  const shownCalls = await shown;
  const cur = new Map<string, Row>();
  const prev = new Map<string, Row>();
  for (const r of rows) (r.rn === 1 ? cur : prev).set(r.symbol, r);
  for (const symbol of list) {
    let c: Brief | undefined = cur.get(symbol);
    let p: Brief | undefined = prev.get(symbol);
    const s = shownCalls?.get(symbol);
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
