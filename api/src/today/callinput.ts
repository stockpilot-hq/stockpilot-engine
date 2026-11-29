// What the call line is made from, read once: the latest 63-day call per stock, what is held and watched, what the owners
// set aside with Not now, and the money left this month. Today and the morning email both read it.
import type { Ctx } from "../app";
import { istText } from "../app";

export type CallRow = { symbol: string; verdict: string; chance: number | null; made_on: string };

export async function loadCallInput(ctx: Ctx, day: string) {
  const calls = (
    (await ctx.d1
      .prepare(
        "select c.symbol, c.verdict, c.chance, c.made_on from calls c join (select exchange, symbol, max(made_on) as m from calls group by exchange, symbol) l on l.exchange = c.exchange and l.symbol = c.symbol and l.m = c.made_on where c.horizon_days = 63",
      )
      .all()) as { results: CallRow[] }
  ).results;
  const held = new Set(
    (
      (await ctx.d1
        .prepare(
          `select distinct h.symbol from holdings h join (select account, source, max(snapshot_at) as at from holdings group by account, source) m on m.account = h.account and m.source = h.source and m.at = h.snapshot_at where h.kind = 'stock'`,
        )
        .all()) as { results: { symbol: string }[] }
    ).results.map((x) => x.symbol),
  );
  const watched = new Set(
    (
      (await ctx.d1.prepare("select id from watchlist where kind = 'stock'").all()) as {
        results: { id: string }[];
      }
    ).results.map((x) => x.id),
  );
  const hidden = new Set(
    (
      (await ctx.d1
        .prepare("select symbol from not_now where until > ?")
        .bind(istText(ctx.now()))
        .all()) as { results: { symbol: string }[] }
    ).results.map((x) => x.symbol),
  );
  const budget = (await ctx.d1
    .prepare("select amount_inr from money_budgets where month = ?")
    .bind(day.slice(0, 7))
    .first()) as { amount_inr: number } | null;
  const spent = (await ctx.d1
    .prepare(
      "select coalesce(sum(quantity * price), 0) as s from trades where side = 'buy' and kind = 'stock' and substr(trade_date, 1, 7) = ?",
    )
    .bind(day.slice(0, 7))
    .first()) as { s: number } | null;
  const moneyLeft = budget ? budget.amount_inr - (spent?.s ?? 0) : null;
  return { calls, held, watched, hidden, moneyLeft };
}
