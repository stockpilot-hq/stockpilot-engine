// Change marks: a row is marked when it differs between a dataset's previous and current run, so
// marks follow from publishing with no Job of their own. "Seen" is one shared row per dataset row
// and run: opening a row clears it for both of us.
import { diffRows, hasNews, type MarksAnswer, SeenBody } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText } from "../app";
import { type Datasets, defaultDatasets } from "../publish/lib";
import { readRuns } from "../publish/read";

export async function computeMarks(
  ctx: Ctx,
  all: Datasets = defaultDatasets,
): Promise<MarksAnswer> {
  const seen = new Set(
    (
      (await ctx.d1.prepare("select dataset, row_key, run_id from mark_seen").all()) as {
        results: { dataset: string; row_key: string; run_id: string }[];
      }
    ).results.map((s) => `${s.dataset}\u0000${s.row_key}\u0000${s.run_id}`),
  );
  const items: MarksAnswer["items"] = [];
  const news: MarksAnswer["news"] = [];
  // A dataset with no run reads as null and is skipped.
  const names = Object.keys(all).sort();
  const published = await Promise.all(names.map((dataset) => readRuns(ctx, dataset)));
  for (const [i, runs] of published.entries()) {
    const dataset = names[i] as string;
    if (!runs) continue;
    const { runId, current, previous } = runs;
    const changed = diffRows(previous, current);
    const changedKeys = new Set(changed.map((c) => c.key));
    for (const c of changed)
      items.push({
        dataset,
        key: c.key,
        runId,
        fields: c.fields,
        isNew: c.isNew,
        seen: seen.has(`${dataset}\u0000${c.key}\u0000${runId}`),
      });
    for (const r of current) {
      const key = (r.symbol ?? r.id) as string | undefined;
      if (key && hasNews(r) && !changedKeys.has(key)) news.push({ dataset, key });
    }
  }
  return { items, unseen: items.filter((i) => !i.seen).length, news };
}

export function marksRoutes(ctx: Ctx, opts: { datasets?: Datasets } = {}) {
  const all = opts.datasets ?? defaultDatasets;
  const app = new Hono();
  app.get("/api/marks", ctx.guard.person, async (c) => c.json(await computeMarks(ctx, all)));
  app.post("/api/marks/seen", ctx.guard.person, async (c) => {
    const body = SeenBody.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) return c.json({ error: "say a dataset and key, or all" }, 400);
    const who = (c as unknown as { get(k: string): string | undefined }).get("person") ?? null;
    const at = istText(ctx.now());
    const answer = await computeMarks(ctx, all);
    const todo = answer.items.filter(
      (i) =>
        !i.seen &&
        ("all" in body.data || (i.dataset === body.data.dataset && i.key === body.data.key)),
    );
    for (const i of todo)
      await ctx.d1
        .prepare(
          "insert or ignore into mark_seen (dataset, row_key, run_id, seen_at, by_person) values (?, ?, ?, ?, ?)",
        )
        .bind(i.dataset, i.key, i.runId, at, who)
        .run();
    return c.json({ marked: todo.length });
  });
  return app;
}

export default (ctx: Ctx) => marksRoutes(ctx);
