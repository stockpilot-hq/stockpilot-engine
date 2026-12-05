// The ingest door (from v2's web/ingest): write-only, HMAC-signed.

import { type Dataset, datasets, IngestRequest } from "@stockpilot/contract";
import { Hono } from "hono";
import { z } from "zod";
import { type Ctx, rawBody } from "../app";
import { replaceUnlessSame } from "../writes/unchanged";

/** Rows a batch changed: D1 reports `meta.changes` per statement. */
export const changed = (done: unknown[]) =>
  done.reduce<number>((n, r) => n + ((r as { meta?: { changes?: number } }).meta?.changes ?? 0), 0);

const IDENT = /^[a-z][a-z0-9_]*$/;

function json(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.post("/api/ingest", ctx.guard.ingest, async (c) => {
    const req = IngestRequest.safeParse(json(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const ds = Object.hasOwn(datasets, req.data.dataset)
      ? (datasets as Record<string, Dataset>)[req.data.dataset]
      : undefined;
    // Only a dataset that names a kept table (owner data or a record) is written here; published data is Parts.
    const table = ds?.table;
    if (!ds || !table || !(ds.row instanceof z.ZodObject) || !IDENT.test(table))
      return c.json({ error: "dataset not allowed" }, 403);

    // Row checks hold a row back; the rest of the batch still goes in.
    const good = req.data.rows.flatMap((r) => {
      const p = (ds.row as z.ZodObject).safeParse(r);
      return p.success ? [p.data as Record<string, unknown>] : [];
    });
    const held = req.data.rows.length - good.length;

    const take = good;

    let written = 0;
    if (take.length > 0) {
      const cols = Object.keys((ds.row as z.ZodObject).shape);
      const done = await ctx.d1.batch([
        // a row already stored with the same values writes nothing
        ...take.map((r) => {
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
    return c.json({ accepted: take.length, held_back: held, written });
  });

  // The stocks the app shows by name: the forecast Job stores a call row only for these and the day's top list (brief D7).
  app.get("/api/ingest/watched-symbols", ctx.guard.ingest, async (c) => {
    const rows = (await ctx.d1
      .prepare("select id from watchlist where kind = 'stock' order by id")
      .all()) as { results: { id: string }[] };
    return c.json({ symbols: rows.results.map((r) => r.id.toUpperCase()) });
  });

  return app;
}
