// News: the append-only impact door (Job only), ranked cards, and one stock's news. Impact rows are only ever
// inserted; a second write of the same item and stock is ignored and the triggers refuse update and delete.
import {
  callChip,
  type NewsCardImpact,
  NewsImpactRequest,
  type NewsImpactRow,
  type NewsItemRow,
  type NewsLook,
  type NewsResponse,
  newsImpactRowCheck,
  type Verdict,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText, rawBody } from "../app";
import { currentCall } from "../calls/latest";
import { readDataset, readStocks } from "../publish/read";
import { stockInfo } from "../stocks/info";
import { readImpact } from "./impact";

const WEEK_MS = 7 * 86400_000;
// The owner's caps (29 Nov 2026): the newest 100 stories on Market & News, and 20 per stock.
const NEWS_CARDS = 100;
const STOCK_CARDS = 20;

/** The part of an impact row a card draws. */
const cardImpact = (x: NewsImpactRow): NewsCardImpact => ({
  id: x.id,
  symbol: x.symbol,
  direction: x.direction,
  size: x.size,
  sector_only: x.sector_only,
  why_en: x.why_en,
  why_bn: x.why_bn,
});

export default function routes(ctx: Ctx) {
  const app = new Hono();

  // The published items (the `news_items` Part, up to 90 days), newest first. Items are small and the Part is one row read.
  const newest = async (): Promise<NewsItemRow[]> =>
    (await readDataset<NewsItemRow>(ctx, "news_items")).sort((a, b) =>
      a.published_at < b.published_at ? 1 : a.published_at > b.published_at ? -1 : 0,
    );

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

  // The stories, their impacts and a look at every stock they touch. The items and the impacts are read side by side;
  // the names, closes and calls (each its own Parts) are read side by side once the symbols are known.
  app.get("/api/news", ctx.guard.person, async (c) => {
    const [items, impacts] = await Promise.all([
      newest(),
      readImpact(ctx.d1, {
        since: new Date(ctx.now().getTime() - WEEK_MS).toISOString(),
        limit: NEWS_CARDS,
      }),
    ]);
    const shown = items.slice(0, NEWS_CARDS).map((i) => ({
      ...i,
      impacts: impacts.filter((x) => x.item_id === i.id).map(cardImpact),
    }));
    const symbols = [...new Set(shown.flatMap((i) => i.impacts.map((x) => x.symbol)))];
    // The night's calls Part holds a call for every stock, so the chip needs no table read after it (a stock it does not
    // hold shows no chip).
    const [info, calls] = await Promise.all([
      stockInfo(ctx, symbols),
      readStocks<{
        symbol: string;
        verdict: Verdict;
        made_on: string;
        exchange: string;
        horizon_days: number;
      }>(ctx, "calls_runs", symbols),
    ]);
    const looks: Record<string, NewsLook> = {};
    for (const s of symbols) {
      const i = info.get(s);
      const call = currentCall(calls.filter((x) => x.symbol === s));
      looks[s] = {
        name: i?.name ?? null,
        spark: i?.spark ?? [],
        price: i?.price ?? null,
        prev_close: i?.prev_close ?? null,
        chip: call ? callChip(call.verdict) : null,
      };
    }
    return c.json({ items: shown, looks } satisfies NewsResponse);
  });

  app.get("/api/news/stock/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    const impacts = await readImpact(ctx.d1, { symbols: [symbol], limit: STOCK_CARDS });
    const items = new Map(
      (await readDataset<NewsItemRow>(ctx, "news_items")).map((i) => [i.id, i]),
    );
    return c.json({
      symbol,
      news: impacts.flatMap((x) => {
        const item = items.get(x.item_id);
        return item ? [{ ...item, impact: x }] : [];
      }),
    });
  });

  return app;
}
