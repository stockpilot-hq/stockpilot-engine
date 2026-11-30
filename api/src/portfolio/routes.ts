// PORTFOLIO's backend: raw holdings, trades and corporate actions behind sign-in (the browser computes with
// `money`), and the owner's budget and target mix. Reads only from the broker's stored rows; no broker call.
import {
  ActionsResponse,
  BudgetBody,
  HoldingsResponse,
  MixBody,
  PlanResponse,
  TradesResponse,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { compare } from "../../../money/src/budget/allocation";
import { type Ctx, istDay, istText } from "../app";
import { ownerOnly } from "../auth/lib";
import { readRows } from "../publish/read";

// biome-ignore lint/suspicious/noExplicitAny: D1 rows are untyped; each column is read once, below.
type Row = Record<string, any>;
const all = async (ctx: Ctx, sql: string): Promise<Row[]> =>
  ((await ctx.d1.prepare(sql).all()) as { results?: Row[] }).results ?? [];

const first = async (ctx: Ctx, sql: string, ...args: unknown[]): Promise<Row | undefined> =>
  (
    (await ctx.d1
      .prepare(sql)
      .bind(...args)
      .all()) as { results?: Row[] }
  ).results?.[0];

export default function routes(ctx: Ctx) {
  const app = new Hono();

  // The newest snapshot of each source, so a new Kite sync shows at once with no Job (C-059-2).
  app.get("/api/portfolio/holdings", ctx.guard.person, async (c) => {
    const rows = await all(
      ctx,
      `select h.account, h.source, h.snapshot_at, h.kind, h.symbol, h.isin, h.quantity, h.avg_price
       from holdings h
       join (select account, source, max(snapshot_at) as at from holdings group by account, source) m
         on m.account = h.account and m.source = h.source and m.at = h.snapshot_at
       order by h.source, h.symbol`,
    );
    return c.json(
      HoldingsResponse.parse({ holdings: rows.map((r) => ({ ...r, isin: r.isin ?? null })) }),
    );
  });

  app.get("/api/portfolio/trades", ctx.guard.person, async (c) => {
    const rows = await all(
      ctx,
      "select trade_key, account, source, source_ref, kind, symbol, isin, side, trade_date, quantity, price from trades order by trade_date, trade_key",
    );
    return c.json(
      TradesResponse.parse({
        trades: rows.map((r) => ({ ...r, isin: r.isin ?? null, price: r.price ?? null })),
      }),
    );
  });

  app.get("/api/portfolio/corporate-actions", ctx.guard.person, async (c) => {
    const rows = await all(
      ctx,
      `select a.symbol, a.ex_date, a.kind, a.isin, a.numerator, a.denominator, a.subject, a.source,
              t.symbol as t_symbol, t.new_isin, t.new_symbol, t.cost_fraction, t.price
       from corporate_actions a
       left join action_terms t on t.symbol = a.symbol and t.ex_date = a.ex_date and t.kind = a.kind
       order by a.ex_date, a.symbol, a.kind`,
    );
    const actions = rows.map((r) => ({
      symbol: r.symbol,
      ex_date: r.ex_date,
      kind: r.kind,
      isin: r.isin ?? null,
      numerator: r.numerator,
      denominator: r.denominator,
      subject: r.subject,
      source: r.source,
      terms: r.t_symbol
        ? {
            new_isin: r.new_isin ?? null,
            new_symbol: r.new_symbol ?? null,
            cost_fraction: r.cost_fraction ?? null,
            price: r.price ?? null,
          }
        : null,
    }));
    return c.json(ActionsResponse.parse({ actions }));
  });

  // Budget and mix are the owner's alone, to read and to write (C-057-1): the father gets 403.
  app.get("/api/portfolio/settings", ownerOnly(ctx), async (c) => {
    const b = await all(ctx, "select month, amount_inr from money_budgets order by month");
    const m = await all(ctx, "select asset_class, share from money_mix order by asset_class");
    const def = b.find((r) => r.month === "default");
    return c.json({
      budget: def
        ? {
            default: def.amount_inr,
            months: Object.fromEntries(
              b.filter((r) => r.month !== "default").map((r) => [r.month, r.amount_inr]),
            ),
          }
        : null,
      mix: m.length ? Object.fromEntries(m.map((r) => [r.asset_class, r.share])) : null,
    });
  });
  // This month's money and the mix against target, from rows already stored (no broker call). Funds are priced by
  // matching the held name or scheme code to the funds Part; RSUs by the latest US close times the stored rate.
  app.get("/api/portfolio/plan", ownerOnly(ctx), async (c) => {
    const month = istDay(ctx.now()).slice(0, 7);
    const b = await all(ctx, "select month, amount_inr from money_budgets");
    const own = b.find((r) => r.month === month) ?? b.find((r) => r.month === "default");
    const budget: number | null = own ? own.amount_inr : null;
    const spent: number =
      (
        await first(
          ctx,
          "select coalesce(sum(quantity * coalesce(price, 0)), 0) as s from trades where side = 'buy' and kind != 'rsu' and trade_date >= ? and trade_date < ?",
          `${month}-01`,
          `${month}-32`,
        )
      )?.s ?? 0;
    const m = await all(ctx, "select asset_class, share from money_mix");
    const target = m.length ? Object.fromEntries(m.map((r) => [r.asset_class, r.share])) : null;
    const held = await all(
      ctx,
      `select h.kind, h.symbol, sum(h.quantity) as quantity from holdings h
       join (select account, source, max(snapshot_at) as at from holdings group by account, source) x
         on x.account = h.account and x.source = h.source and x.at = h.snapshot_at
       group by h.kind, h.symbol`,
    );
    const funds = (await readRows(ctx, "funds")) as Row[];
    const fx = (await all(ctx, "select usd_inr from fx_rates order by day desc limit 1"))[0];
    const positions = [];
    for (const h of held) {
      if (h.kind === "stock") {
        const p = await first(
          ctx,
          "select close from stock_history where symbol = ? order by date desc limit 1",
          h.symbol,
        );
        positions.push({
          symbol: h.symbol,
          kind: "equity",
          category: null,
          quantity: h.quantity,
          price: p?.close ?? null,
        });
      } else if (h.kind === "rsu") {
        const p = await first(
          ctx,
          "select close from us_prices where symbol = ? order by date desc limit 1",
          h.symbol,
        );
        positions.push({
          symbol: h.symbol,
          kind: "foreign",
          category: null,
          quantity: h.quantity,
          price: p && fx ? p.close * fx.usd_inr : null,
        });
      } else {
        const key = String(h.symbol).toLowerCase();
        const f = funds.find(
          (x) =>
            x.id === h.symbol ||
            String(x.code) === h.symbol ||
            String(x.name).toLowerCase() === key,
        );
        positions.push({
          symbol: h.symbol,
          kind: "fund",
          category: f?.category ?? null,
          quantity: h.quantity,
          price: f?.nav ?? null,
        });
      }
    }
    const a = compare(positions, target);
    return c.json(
      PlanResponse.parse({
        month,
        budget,
        spent,
        left: budget === null ? null : Math.max(0, budget - spent),
        mix: {
          target_set: a.targetSet,
          total: a.total,
          rows: a.rows.map((r) => ({
            class: r.class,
            label: r.label,
            value: r.value,
            share: r.share,
            target: r.target,
          })),
          unpriced: a.unpriced.length,
        },
      }),
    );
  });
  // A write replaces the whole setting, in one batch, so a half-saved budget or mix cannot be read.
  app.put("/api/portfolio/budget", ownerOnly(ctx), async (c) => {
    const body = BudgetBody.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) return c.json({ error: "bad body" }, 400);
    const at = istText(ctx.now());
    const want = new Map<string, number>([
      ["default", body.data.default],
      ...Object.entries(body.data.months),
    ]);
    const have = (
      (await ctx.d1.prepare("select month, amount_inr from money_budgets").all()) as {
        results: { month: string; amount_inr: number }[];
      }
    ).results;
    // Only what differs is written: a month that is gone is deleted, a new or changed one is upserted, the rest is left alone.
    await ctx.d1.batch([
      ...have
        .filter((r) => !want.has(r.month))
        .map((r) => ctx.d1.prepare("delete from money_budgets where month = ?").bind(r.month)),
      ...[...want]
        .filter(([m, v]) => have.find((r) => r.month === m)?.amount_inr !== v)
        .map(([m, v]) =>
          ctx.d1
            .prepare(
              "insert into money_budgets (month, amount_inr, updated_at) values (?, ?, ?) on conflict(month) do update set amount_inr = excluded.amount_inr, updated_at = excluded.updated_at",
            )
            .bind(m, v, at),
        ),
    ]);
    return c.json({ budget: body.data });
  });
  app.put("/api/portfolio/mix", ownerOnly(ctx), async (c) => {
    const body = MixBody.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) return c.json({ error: "bad body" }, 400);
    const at = istText(ctx.now());
    const have = (
      (await ctx.d1.prepare("select asset_class, share from money_mix").all()) as {
        results: { asset_class: string; share: number }[];
      }
    ).results;
    const want = Object.entries(body.data.mix);
    await ctx.d1.batch([
      ...have
        .filter((r) => !(r.asset_class in body.data.mix))
        .map((r) =>
          ctx.d1.prepare("delete from money_mix where asset_class = ?").bind(r.asset_class),
        ),
      ...want
        .filter(([k, v]) => have.find((r) => r.asset_class === k)?.share !== v)
        .map(([k, v]) =>
          ctx.d1
            .prepare(
              "insert into money_mix (asset_class, share, updated_at) values (?, ?, ?) on conflict(asset_class) do update set share = excluded.share, updated_at = excluded.updated_at",
            )
            .bind(k, v, at),
        ),
    ]);
    return c.json(body.data);
  });
  return app;
}
