// Fund holdings for the overlap screen. Public data: the screen joins them with the person's own stocks in the
// browser (`fundOverlap` in the contract), so no holding is ever sent here. The list Part names the funds; one fund's
// holdings are read only when that fund is asked for.
import { type FundHoldingsRow, fundHoldings } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { readDetail, readList } from "../publish/read";

type Listed = Omit<FundHoldingsRow, "holdings_json">;

export default function routes(ctx: Ctx) {
  const app = new Hono();

  // Which funds have holdings on file, without the holdings themselves.
  app.get("/api/fund-holdings", ctx.guard.person, async (c) => {
    const { as_of, rows } = await readList<Listed>(ctx, "fund_holdings");
    return c.json({
      as_of,
      funds: rows.map(({ id, name, amc, as_of: month }) => ({ id, name, amc, as_of: month })),
    });
  });

  app.get("/api/fund-holdings/:id", ctx.guard.person, async (c) => {
    const id = c.req.param("id");
    const { as_of, rows } = await readList<Listed>(ctx, "fund_holdings");
    const f = rows.find((x) => x.id === id);
    if (!f) return c.json({ error: "no holdings for this fund" }, 404);
    const holdings = await readDetail(ctx, "fund_holdings", id, "holdings_json");
    return c.json({ as_of, fund: { ...f, holdings: fundHoldings(holdings ?? "[]") } });
  });

  return app;
}
