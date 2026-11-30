// The outside-India holdings door: a signed one-time load into the owner tables `fidelity_holdings` and
// `fidelity_lots` (#305). Re-sending the same rows changes nothing. The parser that reads the statement is
// py/stockpilot/trades/fidelity_lots.py; the loader that sends the file is py/stockpilot/trades/outside_india_load.py.
import { OutsideIndiaLoad } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, rawBody } from "../app";

export function lotsRoutes(ctx: Ctx) {
  const app = new Hono();

  app.post("/api/holdings/outside-india", ctx.guard.ingest, async (c) => {
    let body: unknown;
    try {
      body = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const req = OutsideIndiaLoad.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const { holdings, lots } = req.data;
    const statements = [
      ...holdings.map((h) =>
        ctx.d1
          .prepare(
            "insert or replace into fidelity_holdings (as_of, symbol, isin, quantity, cost_basis_inr, value_inr, price_usd) values (?,?,?,?,?,?,?)",
          )
          .bind(h.as_of, h.symbol, h.isin, h.quantity, h.cost_basis_inr, h.value_inr, h.price_usd),
      ),
      ...lots.map((l) =>
        ctx.d1
          .prepare(
            "insert or replace into fidelity_lots (as_of, symbol, isin, acquired_on, quantity, cost_basis_inr, cost_per_share_inr, value_inr, gain_inr, sale_available, grant_date, term) values (?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            l.as_of,
            l.symbol,
            l.isin,
            l.acquired_on,
            l.quantity,
            l.cost_basis_inr,
            l.cost_per_share_inr,
            l.value_inr,
            l.gain_inr,
            l.sale_available,
            l.grant_date,
            l.term,
          ),
      ),
    ];
    if (statements.length > 0) await ctx.d1.batch(statements);
    return c.json({ ok: true, holdings: holdings.length, lots: lots.length });
  });

  return app;
}

export default (ctx: Ctx) => lotsRoutes(ctx);
