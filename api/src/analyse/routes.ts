// Analyse: the Job's read of public inputs for one stock (its entry in the stock's shard screen), the Job's write of one
// call per stock and day, and the person's read of that call. Nothing here knows what anyone holds.
import { AnalyseCall, analyseCallCheck } from "@stockpilot/contract";
import { Hono } from "hono";
import { type GithubBot, githubFromEnv } from "../../../adapters/src/github";
import { type Ctx, istText, rawBody } from "../app";
import { startRun } from "../dispatch";
import { readStockEntries } from "../screenstore/reader";

const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;

type Stored = {
  symbol: string;
  day: string;
  call: string;
  chance_pct: number;
  source: string;
  summary_en: string | null;
  summary_bn: string | null;
  reasons: string;
  risks: string;
  model: string | null;
  note: string | null;
  stored_at: string;
};

const shape = (r: Stored) => ({
  ...r,
  reasons: JSON.parse(r.reasons) as unknown,
  risks: JSON.parse(r.risks) as unknown,
});

export function analyseRoutes(ctx: Ctx, opts: { github?: GithubBot } = {}) {
  const app = new Hono();

  // What the Job reads for one stock: the sections the pane itself shows (name, daily closes, the code's call, the stories tagged to
  // it with their impact lines). Public data only; nothing here knows what anyone holds.
  app.get("/api/analyse/inputs/:symbol", ctx.guard.ingest, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    if (!SYMBOL.test(symbol)) return c.json({ error: "bad symbol" }, 400);
    const entry = (await readStockEntries(ctx, [symbol])).get(symbol);
    const { head, chart, call, news } = entry ?? {};
    return c.json({
      name: head?.name ?? "",
      call: call ?? null,
      history: (chart?.d ?? []).map((date, i) => ({ date, close: chart?.c[i] ?? null })),
      news: (news?.stories ?? []).flatMap((s) => {
        const mine = s.stocks.find((x) => x.symbol === symbol);
        return mine
          ? [{ id: s.id, title: s.title, direction: mine.direction, why_en: mine.why_en }]
          : [];
      }),
    });
  });

  app.post("/api/analyse/call", ctx.guard.ingest, async (c) => {
    let body: unknown;
    try {
      body = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const req = AnalyseCall.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const refused = analyseCallCheck(req.data);
    if (refused) return c.json({ error: refused }, 422);
    const k = req.data;
    await ctx.d1
      .prepare(
        "insert or replace into analyse_calls (key, symbol, day, call, chance_pct, source, summary_en, summary_bn, reasons, risks, model, note, stored_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .bind(
        `${k.symbol}|${k.day}`,
        k.symbol,
        k.day,
        k.call,
        k.chance_pct,
        k.source,
        k.summary_en,
        k.summary_bn,
        JSON.stringify(k.reasons),
        JSON.stringify(k.risks),
        k.model,
        k.note,
        istText(ctx.now()),
      )
      .run();
    return c.json({ ok: true });
  });

  // The newest call for a stock; the browser adds the tax and "if you act" lines on the device.
  app.get("/api/analyse/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    const r = (await ctx.d1
      .prepare(
        "select symbol, day, call, chance_pct, source, summary_en, summary_bn, reasons, risks, model, note, stored_at from analyse_calls where symbol = ? order by day desc limit 1",
      )
      .bind(symbol)
      .first()) as Stored | null;
    return c.json({ symbol, call: r ? shape(r) : null });
  });

  // The Analyse button: the Job is dispatched at once. The page waits for the call it stores; nothing here tracks the run.
  app.post("/api/analyse/:symbol/run", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    if (!SYMBOL.test(symbol)) return c.json({ error: "bad symbol" }, 400);
    const bot = opts.github ?? githubFromEnv(ctx.env as Record<string, string | undefined>);
    if (!bot) return c.json({ error: "the dispatcher has no bot key yet" }, 503);
    try {
      await startRun(bot, { jobs: "analyse", subject: symbol });
    } catch (e) {
      const error =
        `could not start the analysis: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
      return c.json({ state: "failed", error }, 502);
    }
    return c.json({ state: "queued" }, 202);
  });

  return app;
}

export default (ctx: Ctx) => analyseRoutes(ctx);
