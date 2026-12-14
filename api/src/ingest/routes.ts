// The ingest door (from v2's web/ingest): write-only, HMAC-signed.

import { INGEST_TABLES, IngestRequest } from "@stockpilot/contract";
import { Hono } from "hono";
import { readCloudflareUsage } from "../admin/monitor-usage";
import { type Ctx, rawBody } from "../app";
import { replaceUnlessSame } from "../db/unchanged";

/** Rows a batch changed: D1 reports `meta.changes` per statement. */
export const changed = (done: unknown[]) =>
  done.reduce<number>((n, r) => n + ((r as { meta?: { changes?: number } }).meta?.changes ?? 0), 0);

function json(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export default function routes(ctx: Ctx, analytics?: typeof fetch) {
  const app = new Hono();

  app.post("/api/ingest", ctx.guard.ingest, async (c) => {
    const req = IngestRequest.safeParse(json(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const schema = INGEST_TABLES[req.data.table];
    const table = req.data.table;

    // Row checks hold a row back; the rest of the batch still goes in.
    const good = req.data.rows.flatMap((r) => {
      const p = schema.safeParse(r);
      return p.success ? [p.data as Record<string, unknown>] : [];
    });
    const held = req.data.rows.length - good.length;

    let written = 0;
    if (good.length > 0) {
      const cols = Object.keys(schema.shape);
      const done = await ctx.d1.batch([
        // a row already stored with the same values writes nothing
        ...good.map((r) => {
          const u = replaceUnlessSame(
            table,
            cols,
            cols.map((k) => r[k]),
          );
          return ctx.d1.prepare(u.sql).bind(...u.binds);
        }),
      ]);
      written = changed(done);
    }
    return c.json({ accepted: good.length, held_back: held, written });
  });

  // The stocks the app shows by name: the forecast Job stores a call row only for these and the day's top list (brief D7).
  app.get("/api/ingest/watched-symbols", ctx.guard.ingest, async (c) => {
    const rows = (await ctx.d1
      .prepare("select id from watchlist where kind = 'stock' order by id")
      .all()) as { results: { id: string }[] };
    return c.json({ symbols: rows.results.map((r) => r.id.toUpperCase()) });
  });

  // The stocks the owners hold or watch, for the one Job that reads each of them daily (`model_read`). Held = the newest snapshot of each
  // source. Symbols and ISINs only; no account, quantity or price leaves the Worker.
  app.get("/api/ingest/tracked", ctx.guard.ingest, async (c) => {
    const rows = (await ctx.d1
      .prepare(
        `select upper(id) as symbol, isin from watchlist where kind = 'stock'
         union
         select upper(h.symbol), h.isin from holdings h
           join (select account, source, max(snapshot_at) as at from holdings group by account, source) m
             on m.account = h.account and m.source = h.source and m.at = h.snapshot_at
          where h.kind = 'stock'`,
      )
      .all()) as { results: { symbol: string; isin: string | null }[] };
    const symbols = [...new Set(rows.results.map((r) => r.symbol))].sort();
    const isins = [...new Set(rows.results.flatMap((r) => (r.isin ? [r.isin] : [])))].sort();
    return c.json({ symbols, isins });
  });

  // Today's KV writes (UTC day so far), for the Jobs' quota guard (#515): the Worker holds the analytics token, the runners do not.
  app.get("/api/ingest/kv-usage", ctx.guard.ingest, async (c) => {
    const now = ctx.now();
    const midnight = new Date(Math.floor(now.getTime() / 86_400_000) * 86_400_000);
    try {
      const usage = await readCloudflareUsage(ctx.env as never, now, analytics, midnight);
      return c.json({ writes: usage.kvWrites });
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : String(e) }, 503);
    }
  });

  return app;
}
