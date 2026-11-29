// GET /api/market/indices: the Nifty from the newest `market` row (the market health Job's one row a day).
// The row holds the close and the previous trading day's close (`nifty_prev_close`, absent on older rows), so
// `change_pct` is round((close / prev - 1) * 100, 2). It is null, never guessed, when the previous close is missing,
// zero, negative or not a number. With no run published yet the answer is empty, which the pane says.
import type { IndicesResponse } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { currentPointer } from "../publish/lib";
import { readAll } from "../publish/read";

type MarketRow = { day?: unknown; nifty_close?: unknown; nifty_prev_close?: unknown };

/** Day change in percent, two decimals, from the previous close; null when that is not a positive number. */
function dayChangePct(close: number, prev: unknown): number | null {
  if (typeof prev !== "number" || !Number.isFinite(prev) || prev <= 0) return null;
  // `|| 0` turns -0 (a tiny fall that rounds to zero) into 0, so the JSON never says "-0".
  return Math.round((close / prev - 1) * 100 * 100) / 100 || 0;
}

export default function routes(ctx: Ctx) {
  const app = new Hono();
  app.get("/api/market/indices", ctx.guard.person, async (c) => {
    const empty: IndicesResponse = { as_of: null, indices: [] };
    const p = await currentPointer(ctx, "market");
    if (!p) return c.json(empty);
    // The part first (one row, or none when this isolate holds it); the old read only while no part is published (D10).
    let row: MarketRow | undefined = (await readAll<MarketRow>(ctx, "market"))?.at(-1);
    if (!row) {
      const r = (await ctx.d1
        .prepare(
          "select body from dataset_rows where dataset = 'market' and run_id = ? order by seq desc limit 1",
        )
        .bind(p.runId)
        .first()) as { body: string } | null;
      if (!r) return c.json(empty);
      try {
        row = JSON.parse(r.body) as MarketRow;
      } catch {
        return c.json(empty);
      }
    }
    const day = typeof row.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.day) ? row.day : null;
    const close = typeof row.nifty_close === "number" ? row.nifty_close : null;
    if (!day || close === null) return c.json(empty);
    const change_pct = dayChangePct(close, row.nifty_prev_close);
    return c.json({
      as_of: `${day}T15:30:00+05:30`,
      indices: [{ id: "nifty50", name: "Nifty 50", close, change_pct }],
    } satisfies IndicesResponse);
  });
  return app;
}
