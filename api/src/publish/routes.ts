// The publishing door (ADR 0011): a Job writes Parts under its run id, then finishes the run. Finishing
// checks the run and, when it passes, moves the dataset's run record (`pointers`) to it in one write; a failed run leaves
// the last good run served. The door takes Parts only: no row of a dataset is published or staged.
import { type DataKind, kindOf, PartsRequest, PublishFinishRequest } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText, rawBody } from "../app";
import { type Datasets, defaultDatasets, forget, lookup } from "./lib";
import { PartError, writeParts } from "./parts";

/** The parts of a run that are the dataset's rows (`all`, `all1`.., `s0000`..); the rest (meta, details, the search index)
 * are layout. */
const ROW_PARTS = /^(all\d*|s\d{4})$/;
const DETAIL_PARTS = /^d\d{4}$/;

const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export function publishRoutes(
  ctx: Ctx,
  all: Datasets = defaultDatasets,
  kindFor: (dataset: string) => DataKind | undefined = kindOf,
) {
  const app = new Hono();
  const door = (name: string) => lookup(all, name);

  /** The rows of a run, read back from its Parts, each with its heavy field from the detail slices (`d0000`..) when the
   * list parts leave it out (a fund's NAVs). Only for a dataset with a row or run check. */
  const rowsOfRun = async (dataset: string, runId: string) => {
    const r = (await ctx.d1
      .prepare("select part, body from parts where dataset = ? and run_id = ? order by part")
      .bind(dataset, runId)
      .all()) as { results: { part: string; body: string }[] };
    const rowsIn = (body: string) =>
      (JSON.parse(body) as { rows?: Record<string, unknown>[] }).rows ?? [];
    const detail = new Map<unknown, Record<string, unknown>>();
    for (const p of r.results)
      if (DETAIL_PARTS.test(p.part)) for (const d of rowsIn(p.body)) detail.set(d.id, d);
    return r.results
      .filter((p) => ROW_PARTS.test(p.part))
      .flatMap((p) => rowsIn(p.body))
      .map((row) => (detail.has(row.id) ? { ...row, ...detail.get(row.id) } : row));
  };

  app.post("/api/publish/finish", ctx.guard.ingest, async (c) => {
    const req = PublishFinishRequest.safeParse(parse(rawBody(c)));
    if (!req.success) {
      const i = req.error.issues[0];
      return c.json(
        { error: `bad body: ${i?.path.join(".") || "body"} ${i?.message ?? ""}`.trim() },
        400,
      );
    }
    const b = req.data;
    const ds = door(b.dataset);
    if (!ds) return c.json({ error: "dataset not allowed" }, 403);
    if (b.rows === undefined)
      return c.json({ error: "bad body: rows is required for a dataset published as Parts" }, 400);

    let rowCount = b.rows;
    let held = b.held_back ?? 0;
    let reason: string | null = null;
    let rows: Record<string, unknown>[] | undefined;
    if (ds.rowCheck || ds.runCheck) {
      // The run's Parts are stored already: its rows are checked as they stand. A row that fails counts as held back.
      rows = await rowsOfRun(ds.name, b.run_id);
      rowCount = rows.length;
      for (const r of rows) {
        const p = ds.row.safeParse(r);
        if (!p.success || ds.rowCheck?.(p.data as Record<string, unknown>)) held++;
      }
    }
    if (rowCount === 0) reason = "the run holds no rows";
    else if (held / (held + rowCount) > (ds.heldBackLimit ?? 0.2))
      reason = `${held} of ${held + rowCount} rows were held back, over the limit`;
    else if (ds.runCheck) reason = ds.runCheck({ rowCount, rows, summary: b.summary ?? {} });

    const serving = async () => {
      const p = (await ctx.d1
        .prepare("select run_id, as_of from pointers where dataset = ?")
        .bind(ds.name)
        .first()) as { run_id: string; as_of: string } | null;
      return p ? { run_id: p.run_id, as_of: p.as_of } : null;
    };
    if (reason)
      return c.json({ published: false, run_id: b.run_id, reason, serving: await serving() }, 422);

    const summary = JSON.stringify({
      rows: rowCount,
      held_back: held,
      source: b.source,
      fetched_at: b.fetched_at,
      ...(b.summary ?? {}),
    });
    await ctx.d1.batch([
      // The one write that moves what screens read.
      ctx.d1
        .prepare(
          `insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, summary)
           values (?, ?, null, ?, ?, ?, ?)
           on conflict(dataset) do update set previous_run_id = pointers.run_id, run_id = excluded.run_id,
             as_of = excluded.as_of, published_at = excluded.published_at, rows = excluded.rows,
             summary = excluded.summary`,
        )
        .bind(ds.name, b.run_id, b.as_of, istText(ctx.now()), rowCount, summary),
      // Keep the current and the previous run's Parts (for change marks); older ones, and those of failed runs, go.
      ctx.d1
        .prepare(
          "delete from parts where dataset = ? and run_id not in (select run_id from pointers where dataset = ? union select previous_run_id from pointers where dataset = ? and previous_run_id is not null)",
        )
        .bind(ds.name, ds.name, ds.name),
    ]);
    forget(ctx, ds.name);
    return c.json({ published: true, run_id: b.run_id, reason: null, serving: await serving() });
  });

  // Shared daily data as Parts (brief D4): one batch of Parts under the run's id.
  app.post("/api/publish/parts", ctx.guard.ingest, async (c) => {
    const req = PartsRequest.safeParse(parse(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const ds = door(req.data.dataset);
    if (!ds) return c.json({ error: "dataset not allowed" }, 403);
    try {
      return c.json(await writeParts(ctx, req.data, kindFor(req.data.dataset)));
    } catch (e) {
      if (e instanceof PartError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  return app;
}

export default function routes(ctx: Ctx) {
  return publishRoutes(ctx);
}
