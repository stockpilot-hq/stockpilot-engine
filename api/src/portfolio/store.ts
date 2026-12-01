// The owner's small tables the portfolio routes read: the newest snapshot of each source, and the month's money.
// Each read is one statement, so a route asks for what it needs and issues the reads side by side.
import type { BudgetBody } from "@stockpilot/contract";
import type { Ctx } from "../app";

// biome-ignore lint/suspicious/noExplicitAny: D1 rows are untyped; each column is read once, below.
export type Row = Record<string, any>;

export const all = async (ctx: Ctx, sql: string, ...args: unknown[]): Promise<Row[]> =>
  (
    (await ctx.d1
      .prepare(sql)
      .bind(...args)
      .all()) as { results?: Row[] }
  ).results ?? [];

/** The newest snapshot of each source, so a new Kite sync shows at once with no Job (C-059-2). */
export const latestHoldings = (ctx: Ctx) =>
  all(
    ctx,
    `select h.account, h.source, h.snapshot_at, h.kind, h.symbol, h.isin, h.quantity, h.avg_price
     from holdings h
     join (select account, source, max(snapshot_at) as at from holdings group by account, source) m
       on m.account = h.account and m.source = h.source and m.at = h.snapshot_at
     order by h.source, h.symbol`,
  );

/** The newest statement of each holding outside India (the owner's one-time load, `fidelity_holdings`). */
export const outsideHoldings = (ctx: Ctx) =>
  all(
    ctx,
    `select f.as_of, f.symbol, f.quantity, f.cost_basis_inr, f.value_inr, f.price_usd
     from fidelity_holdings f
     join (select symbol, max(as_of) as at from fidelity_holdings group by symbol) m
       on m.symbol = f.symbol and m.at = f.as_of
     order by f.symbol`,
  );

/** Every budget figure: the default (null until set) and each month's own. */
export async function budgetRows(
  ctx: Ctx,
): Promise<{ default: number | null; months: Record<string, number> }> {
  const b = await all(ctx, "select month, amount_inr from money_budgets order by month");
  return {
    default: b.find((r) => r.month === "default")?.amount_inr ?? null,
    months: Object.fromEntries(
      b.filter((r) => r.month !== "default").map((r) => [r.month, r.amount_inr]),
    ),
  };
}

/** The budget settings as the owner saved them; null until a default is set. */
export async function budgetSettings(ctx: Ctx): Promise<BudgetBody | null> {
  const { default: def, months } = await budgetRows(ctx);
  return def === null ? null : { default: def, months };
}

/** Rupees put into stocks and funds in a calendar month "YYYY-MM" (RSU vests are not bought). */
export async function spentIn(ctx: Ctx, month: string): Promise<number> {
  const r = await all(
    ctx,
    "select coalesce(sum(quantity * coalesce(price, 0)), 0) as s from trades where side = 'buy' and kind != 'rsu' and trade_date >= ? and trade_date < ?",
    `${month}-01`,
    `${month}-32`,
  );
  return r[0]?.s ?? 0;
}
