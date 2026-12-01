// The outside-India holdings door: a signed one-time load into the owner tables `fidelity_holdings` and
// `fidelity_lots` (#305). Re-sending the same rows changes nothing. The parser that reads the statement is
// py/stockpilot/trades/fidelity_lots.py; the loader that sends the file is py/stockpilot/trades/outside_india_load.py.
import { OutsideIndiaLoad } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, rawBody } from "../app";
import { changed } from "../ingest/routes";
import { replaceUnlessSame } from "../writes/unchanged";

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
    const HOLD = [
      "as_of",
      "symbol",
      "isin",
      "quantity",
      "cost_basis_inr",
      "value_inr",
      "price_usd",
    ];
    const LOT = [
      "as_of",
      "symbol",
      "isin",
      "acquired_on",
      "quantity",
      "cost_basis_inr",
      "cost_per_share_inr",
      "value_inr",
      "gain_inr",
      "sale_available",
      "grant_date",
      "term",
    ] as const;
    // A row already stored with the same values writes nothing (and says so in `lots_written`).
    const put = (table: string, cols: readonly string[], row: Record<string, unknown>) => {
      const u = replaceUnlessSame(
        table,
        [...cols],
        cols.map((k) => row[k]),
      );
      return ctx.d1.prepare(u.sql).bind(...u.binds);
    };
    const statements = [
      ...holdings.map((h) => put("fidelity_holdings", HOLD, h)),
      ...lots.map((l) => put("fidelity_lots", LOT, l)),
    ];
    let lotsWritten = 0;
    if (statements.length > 0) {
      const done = await ctx.d1.batch(statements);
      lotsWritten = changed(done.slice(holdings.length));
    }
    return c.json({
      ok: true,
      holdings: holdings.length,
      lots: lots.length,
      lots_written: lotsWritten,
    });
  });

  return app;
}

export default (ctx: Ctx) => lotsRoutes(ctx);
