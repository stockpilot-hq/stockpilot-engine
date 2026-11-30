// The bench's door: the Job reads what it last scored and reports a new score.
import { BenchReport } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText, rawBody } from "../app";

type Row = { at: string; body: string };

export async function latestReport(
  ctx: Pick<Ctx, "d1">,
): Promise<(BenchReport & { at: string }) | null> {
  const r = (await ctx.d1
    .prepare("select at, body from bench_reports order by at desc limit 1")
    .first()) as Row | null;
  return r ? { ...(JSON.parse(r.body) as BenchReport), at: r.at } : null;
}

export function benchRoutes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/bench/status", ctx.guard.ingest, async (c) => {
    const r = await latestReport(ctx);
    return c.json({
      fingerprint: r?.fingerprint ?? null,
      comparison: r?.comparison ?? null,
      forecast_model: r?.forecast_model ?? "haiku",
      red: r?.red ?? [],
    });
  });

  app.get("/api/bench/latest", ctx.guard.person, async (c) =>
    c.json({ report: await latestReport(ctx) }),
  );

  app.post("/api/bench/report", ctx.guard.ingest, async (c) => {
    let body: unknown;
    try {
      body = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const req = BenchReport.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const at = istText(ctx.now());
    await ctx.d1
      .prepare(
        "insert or replace into bench_reports (at, fingerprint, model, red, body) values (?,?,?,?,?)",
      )
      .bind(
        at,
        req.data.fingerprint,
        req.data.model,
        JSON.stringify(req.data.red),
        JSON.stringify(req.data),
      )
      .run();
    return c.json({ ok: true });
  });

  return app;
}
