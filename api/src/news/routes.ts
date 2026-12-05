// News: the append-only impact door (Job only) and the published items the news Job reads back. The screens read news from
// the market and stock payloads (the news_feed Job), not from here. Impact rows are only ever inserted; a second write of
// the same item and stock is ignored and the triggers refuse update and delete.
import { NewsImpactRequest, type NewsItemRow, newsImpactRowCheck } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText, rawBody } from "../app";
import { readDataset } from "../publish/read";

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.post("/api/news/impact", ctx.guard.ingest, async (c) => {
    let body: unknown;
    try {
      body = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const req = NewsImpactRequest.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const held: { id: string; reason: string }[] = [];
    const ok = req.data.rows.filter((r) => {
      const reason = newsImpactRowCheck(r);
      if (reason) held.push({ id: r.id, reason });
      return !reason;
    });
    let written = 0;
    for (const r of ok) {
      const res = (await ctx.d1
        .prepare(
          "insert or ignore into news_impact (id, item_id, symbol, exchange, relation, direction, size, sector_only, why_en, why_bn, weight, judged_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(
          r.id,
          r.item_id,
          r.symbol,
          r.exchange,
          r.relation,
          r.direction,
          r.size,
          r.sector_only ? 1 : 0,
          r.why_en,
          r.why_bn,
          r.weight,
          r.judged_at,
        )
        .run()) as { meta?: { changes?: number } };
      written += res.meta?.changes ?? 0;
    }
    const at = istText(ctx.now());
    for (const id of req.data.judged_ids)
      await ctx.d1
        .prepare("insert or ignore into news_judged (item_id, at) values (?, ?)")
        .bind(id, at)
        .run();
    return c.json({ written, ignored: ok.length - written, held });
  });

  app.get("/api/news/judged", ctx.guard.ingest, async (c) => {
    const r = (await ctx.d1
      .prepare("select item_id from news_judged order by at desc limit 5000")
      .all()) as { results: { item_id: string }[] };
    return c.json({ item_ids: r.results.map((x) => x.item_id) });
  });

  // The news Job reads the published items back to keep the ones still inside 90 days.
  app.get("/api/news/items", ctx.guard.ingest, async (c) =>
    c.json({ rows: await readDataset<NewsItemRow>(ctx, "news_items") }),
  );

  return app;
}
