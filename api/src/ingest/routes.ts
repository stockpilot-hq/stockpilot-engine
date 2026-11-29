// The ingest door (from v2's web/ingest): write-only, HMAC-signed, held to each dataset's day budget.

import { datasets, IngestRequest, migrationDatasets } from "@stockpilot/contract";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { writeBudget } from "../../drizzle/core";
import { type Ctx, istDay, rawBody } from "../app";
import { replaceUnlessSame } from "../writes/unchanged";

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
    // The one-time v2 copy's tables: checked, no day budget, replaced by key so a rerun changes nothing.
    const mig = Object.hasOwn(migrationDatasets, req.data.dataset)
      ? (
          migrationDatasets as Record<
            string,
            (typeof migrationDatasets)[keyof typeof migrationDatasets]
          >
        )[req.data.dataset]
      : undefined;
    if (mig) {
      const keep = req.data.rows.flatMap((r) => {
        const p = mig.row.safeParse(r);
        return p.success ? [p.data as Record<string, unknown>] : [];
      });
      const cols = Object.keys(mig.row.shape);
      const isKey = mig.keys.map((k) => `${k} is ?`).join(" and ");
      const isRow = cols.map((k) => `${k} is ?`).join(" and ");
      // A row already stored with the same values writes nothing (a rerun of the copy is free); a row with the same key and
      // other values is deleted and written again; a new key is written.
      const lean = cols.length + mig.keys.length <= 90;
      const del = lean
        ? `delete from ${mig.table} where ${isKey} and not (${isRow})`
        : `delete from ${mig.table} where ${isKey}`;
      const ins = lean
        ? `insert into ${mig.table} (${cols.join(",")}) select ${cols.map(() => "?").join(",")} where not exists (select 1 from ${mig.table} where ${isKey})`
        : `insert into ${mig.table} (${cols.join(",")}) values (${cols.map(() => "?").join(",")})`;
      for (let i = 0; i < keep.length; i += 40)
        await ctx.d1.batch(
          keep.slice(i, i + 40).flatMap((r) => {
            const keys = mig.keys.map((k) => r[k]);
            const vals = cols.map((k) => r[k]);
            return lean
              ? [
                  ctx.d1.prepare(del).bind(...keys, ...vals),
                  ctx.d1.prepare(ins).bind(...vals, ...keys),
                ]
              : [ctx.d1.prepare(del).bind(...keys), ctx.d1.prepare(ins).bind(...vals)];
          }),
        );
      return c.json({ accepted: keep.length, held_back: req.data.rows.length - keep.length });
    }
    const ds = Object.hasOwn(datasets, req.data.dataset)
      ? (datasets as Record<string, (typeof datasets)[keyof typeof datasets]>)[req.data.dataset]
      : undefined;
    if (!ds || !(ds.row instanceof z.ZodObject) || !IDENT.test(ds.table))
      return c.json({ error: "dataset not allowed" }, 403);

    // Row checks hold a row back; the rest of the batch still goes in.
    const good = req.data.rows.flatMap((r) => {
      const p = (ds.row as z.ZodObject).safeParse(r);
      return p.success ? [p.data as Record<string, unknown>] : [];
    });
    let held = req.data.rows.length - good.length;

    const day = istDay(ctx.now());
    const [saved] = await ctx.db
      .select()
      .from(writeBudget)
      .where(and(eq(writeBudget.day, day), eq(writeBudget.dataset, ds.name)));
    const used = saved?.writes ?? 0;
    const take = good.slice(0, Math.max(0, ds.writeBudget - used));
    held += good.length - take.length;
    if (take.length === 0 && good.length > 0)
      return c.json({ error: "daily write budget reached", held_back: held }, 429);

    if (take.length > 0) {
      const cols = Object.keys((ds.row as z.ZodObject).shape);
      await ctx.d1.batch([
        // a row already stored with the same values writes nothing
        ...take.map((r) => {
          const u = replaceUnlessSame(
            ds.table,
            cols,
            cols.map((k) => r[k]),
          );
          return ctx.d1.prepare(u.sql).bind(...u.binds);
        }),
        ctx.d1
          .prepare(
            "insert into write_budget (day, dataset, writes) values (?, ?, ?) on conflict(day, dataset) do update set writes = writes + excluded.writes",
          )
          .bind(day, ds.name, take.length),
      ]);
    }
    return c.json({ accepted: take.length, held_back: held });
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
