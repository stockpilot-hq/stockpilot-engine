// GET /api/market/indices: the Nifty from the newest `market` row (the market health Job's one row a day).
// The row holds the close and the previous trading day's close (`nifty_prev_close`, absent on older rows), so
// `change_pct` is round((close / prev - 1) * 100, 2). It is null, never guessed, when the previous close is missing,
// zero, negative or not a number. With no run published yet the answer is empty, which the pane says.
import type { IndicesResponse } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { readDataset } from "../publish/read";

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
    // The night's market Part: one row a day, the newest last. Empty before the first run. A row that is there but
    // unreadable still names the Nifty with no figure, so the pane says "no figure" instead of hiding the failure.
    const row = (await readDataset<MarketRow>(ctx, "market")).at(-1);
    if (!row) return c.json({ as_of: null, indices: [] } satisfies IndicesResponse);
    const day = typeof row.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.day) ? row.day : null;
    const close =
      typeof row.nifty_close === "number" && Number.isFinite(row.nifty_close)
        ? row.nifty_close
        : null;
    return c.json({
      as_of: day ? `${day}T15:30:00+05:30` : null,
      indices: [
        {
          id: "nifty50",
          name: "Nifty 50",
          close,
          change_pct: close === null ? null : dayChangePct(close, row.nifty_prev_close),
        },
      ],
    } satisfies IndicesResponse);
  });
  return app;
}
