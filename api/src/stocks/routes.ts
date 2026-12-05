// Stock routes: names and newest prices for a few symbols at once (Holdings).
import { Hono } from "hono";
import type { Ctx } from "../app";
import { stockInfo } from "./info";

const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;

export function stocksRoutes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/stocks/info", ctx.guard.person, async (c) => {
    const symbols = (c.req.query("symbols") ?? "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => SYMBOL.test(s))
      .slice(0, 200);
    const info = await stockInfo(ctx, symbols);
    return c.json({ stocks: [...info].map(([symbol, v]) => ({ symbol, ...v })) });
  });

  return app;
}

export default (ctx: Ctx) => stocksRoutes(ctx);
