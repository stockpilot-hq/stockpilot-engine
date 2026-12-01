// Stock routes: search, one stock, its history, and load-on-demand for a symbol we hold nothing for.

import { HistoryPost, type LoadJob } from "@stockpilot/contract";
import { Hono } from "hono";
import { type GithubBot, githubFromEnv } from "../../../adapters/src/github";
import { type Ctx, istDay, istText, rawBody } from "../app";
import { getJob, jobKey } from "../jobs/runtime";
import { dispatchJob, queueJob } from "../schedule/dispatch";
import { buildChart } from "./chart";
import { stockInfo } from "./info";
import { findStock, readHistory, readSeries, storeHistory } from "./stocks";

const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;
/** The load Job is the history Job with the symbol as its subject; history.yml runs it. */
export const LOAD_KIND = "history";

export async function loadState(ctx: Ctx, symbol: string): Promise<LoadJob | null> {
  const key = jobKey(LOAD_KIND, symbol, istDay(ctx.now()));
  const job = await getJob(ctx, key);
  if (!job) return null;
  return { state: job.status as LoadJob["state"], key, error: job.error ?? null };
}

export function stocksRoutes(ctx: Ctx, opts: { github?: GithubBot } = {}) {
  const app = new Hono();

  app.post("/api/stocks/history", ctx.guard.ingest, async (c) => {
    let body: unknown;
    try {
      body = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const post = HistoryPost.safeParse(body);
    if (!post.success) return c.json({ error: "bad body" }, 400);
    const r = await storeHistory(ctx.d1, post.data);
    return c.json({ stored: r.received, written: r.written });
  });

  // For the history Job's `series` subject: the stocks held or watched, and how far each one's stored series reaches.
  app.get("/api/stocks/tracked", ctx.guard.ingest, async (c) => {
    const r = (await ctx.d1
      .prepare(
        `select t.symbol, s.as_of, s.exchange from (
           select distinct h.symbol from holdings h join (select account, source, max(snapshot_at) as at from holdings group by account, source) m on m.account = h.account and m.source = h.source and m.at = h.snapshot_at where h.kind = 'stock'
           union select upper(id) from watchlist where kind = 'stock') t
         left join stock_series s on s.symbol = t.symbol order by t.symbol`,
      )
      .all()) as { results: { symbol: string; as_of: string | null; exchange: string | null }[] };
    return c.json({ stocks: r.results });
  });

  app.post("/api/stocks/series", ctx.guard.ingest, async (c) => {
    let body: unknown;
    try {
      body = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const b = body as { symbol?: string; exchange?: string; rows?: unknown[][] };
    if (
      !b.symbol ||
      !SYMBOL.test(b.symbol) ||
      !["NSE", "BSE"].includes(b.exchange ?? "") ||
      !Array.isArray(b.rows) ||
      b.rows.length < 2 ||
      b.rows.length > 12000 ||
      !b.rows.every(
        (r) =>
          Array.isArray(r) &&
          r.length === 7 &&
          typeof r[0] === "string" &&
          typeof r[4] === "number",
      )
    )
      return c.json({ error: "bad body" }, 400);
    const asOf = String(b.rows[b.rows.length - 1]?.[0]);
    await ctx.d1
      .prepare(
        "insert into stock_series (symbol, exchange, as_of, body) values (?, ?, ?, ?) on conflict(symbol, exchange) do update set as_of = excluded.as_of, body = excluded.body",
      )
      .bind(b.symbol, b.exchange, asOf, JSON.stringify(b.rows))
      .run();
    return c.json({ stored: b.rows.length, as_of: asOf });
  });

  // Names and newest prices for a few symbols at once (Holdings). Before `/:symbol`, which would take "info".
  app.get("/api/stocks/info", ctx.guard.person, async (c) => {
    const symbols = (c.req.query("symbols") ?? "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => SYMBOL.test(s))
      .slice(0, 200);
    const info = await stockInfo(ctx, symbols);
    return c.json({ stocks: [...info].map(([symbol, v]) => ({ symbol, ...v })) });
  });

  app.get("/api/stocks/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    const entry = await findStock(ctx, symbol);
    const exchange = entry?.exchange ?? "NSE";
    // A read writes nothing (brief D5, D6): opening a stock no longer records a quote watch.
    // The series and the load state are read side by side, one trip after the stock.
    const [series, load] = await Promise.all([
      readSeries(ctx.d1, symbol, exchange),
      loadState(ctx, symbol),
    ]);
    const stats = {
      days: series.length,
      first: series.at(0)?.date ?? null,
      last: series.at(-1)?.date ?? null,
    };
    const last = series.at(-1) ?? null;
    return c.json({
      symbol,
      known: entry !== null || stats.days > 0,
      entry: entry
        ? {
            symbol: entry.symbol,
            exchange: entry.exchange,
            segment: entry.segment,
            name: entry.name,
            status: entry.status,
            isin: entry.isin,
          }
        : null,
      last,
      history: { days: stats.days, first: stats.first, last: stats.last },
      quote: null, // no price fetching in the app (brief D6)
      load,
    });
  });

  app.get("/api/stocks/:symbol/history", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    const entry = await findStock(ctx, symbol);
    const from = c.req.query("from");
    return c.json({
      symbol,
      rows: await readHistory(ctx.d1, symbol, entry?.exchange ?? "NSE", from),
    });
  });

  // The chart file: all-time adjusted prices and the 2- and 10-month averages, built from the stored days.
  app.get("/api/stocks/:symbol/chart", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    const entry = await findStock(ctx, symbol);
    return c.json(buildChart(symbol, await readSeries(ctx.d1, symbol, entry?.exchange ?? "NSE")));
  });

  // An unknown (or empty) symbol starts one load Job. Pressing again while it runs shows the same Job.
  app.post("/api/stocks/:symbol/load", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    if (!SYMBOL.test(symbol)) return c.json({ error: "not a stock symbol" }, 400);
    const existing = await loadState(ctx, symbol);
    if (existing && existing.state !== "failed") return c.json(existing);
    const bot = opts.github ?? githubFromEnv(ctx.env as Record<string, string | undefined>);
    if (!bot) return c.json({ error: "the dispatcher has no bot key yet" }, 503);
    const day = istDay(ctx.now());
    const key = jobKey(LOAD_KIND, symbol, day);
    if (existing) {
      await ctx.d1
        .prepare(
          "update job_runs set status = 'queued', queued_at = ?, dispatched_at = null, dispatch_count = 0, attempts = 0, error = null, retry_at = null where key = ?",
        )
        .bind(istText(ctx.now()), key)
        .run();
    } else await queueJob(ctx, { kind: LOAD_KIND, subject: symbol, day, from: day, to: day });
    try {
      await dispatchJob(
        { github: bot, workflowFor: () => "history.yml" },
        { kind: LOAD_KIND, subject: symbol, day, range_from: day, range_to: day },
      );
      await ctx.d1
        .prepare(
          "update job_runs set dispatched_at = ?, dispatch_count = dispatch_count + 1 where key = ?",
        )
        .bind(istText(ctx.now()), key)
        .run();
    } catch (e) {
      // No tick re-dispatches (the Worker's 5-minute tick is gone): say it failed, and keep why, so the page shows it
      // and the next press starts again.
      const error = `could not start the load: ${e instanceof Error ? e.message : String(e)}`.slice(
        0,
        300,
      );
      await ctx.d1
        .prepare("update job_runs set status = 'failed', error = ? where key = ?")
        .bind(error, key)
        .run();
      return c.json({ state: "failed", key, error } satisfies LoadJob, 502);
    }
    return c.json({ state: "queued", key, error: null } satisfies LoadJob, 202);
  });

  return app;
}

export default (ctx: Ctx) => stocksRoutes(ctx);
