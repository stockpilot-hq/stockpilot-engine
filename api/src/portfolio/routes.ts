// PORTFOLIO's backend: raw holdings, trades and corporate actions behind sign-in (the browser computes with
// `money`), and the owner's budget and target mix. Reads only from the broker's stored rows; no broker call.
import {
  ActionsResponse,
  BudgetBody,
  HoldingsResponse,
  MixBody,
  OverviewResponse,
  TradesResponse,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istDay, istText } from "../app";
import { ownerOnly, personOf } from "../auth/lib";
import { readOverview } from "./overview";
import { all, budgetSettings, latestHoldings } from "./store";

export default function routes(ctx: Ctx) {
  const app = new Hono();

  // Raw rows for the panes that do their own maths (Funds, the Stock page). The Holdings screen reads `overview`.
  app.get("/api/portfolio/holdings", ctx.guard.person, async (c) => {
    const rows = await latestHoldings(ctx);
    return c.json(
      HoldingsResponse.parse({ holdings: rows.map((r) => ({ ...r, isin: r.isin ?? null })) }),
    );
  });

  // Everything the Holdings screen draws, in one read. The month's money is the owner's alone (C-057-1).
  app.get("/api/portfolio/overview", ctx.guard.person, async (c) => {
    const who = personOf(c);
    return c.json(
      OverviewResponse.parse(
        await readOverview(ctx, {
          month: istDay(ctx.now()).slice(0, 7),
          owner: who === "owner" || who === "bot",
        }),
      ),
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
    const [budget, m] = await Promise.all([
      budgetSettings(ctx),
      all(ctx, "select asset_class, share from money_mix order by asset_class"),
    ]);
    return c.json({
      budget,
      mix: m.length ? Object.fromEntries(m.map((r) => [r.asset_class, r.share])) : null,
    });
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
