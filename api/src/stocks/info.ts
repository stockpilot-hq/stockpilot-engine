// A name and the newest price for each of several stocks, in one go: the lists on Today, Watchlist and Holdings
// all draw the same line. The name comes from the universe, the price from a fresh quote when there is one, else
// from the last close we hold (with its day). Nothing is guessed: a stock we know nothing about is all nulls.
import { QUOTE_MAX_AGE_SECONDS, type StockInfo } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { inChunks } from "../db/chunk";

export const NO_INFO: StockInfo = {
  name: null,
  sector: null,
  spark: [],
  price: null,
  prev_close: null,
  price_on: null,
};

export async function stockInfo(ctx: Ctx, symbols: string[]): Promise<Map<string, StockInfo>> {
  const out = new Map<string, StockInfo>();
  const want = [...new Set(symbols.map((s) => s.toUpperCase()))];
  if (!want.length) return out;
  const names = new Map<string, string>();
  const p = (await ctx.d1
    .prepare("select run_id from pointers where dataset = 'universe'")
    .first()) as { run_id: string } | null;
  if (p) {
    const rows = await inChunks(want, async (part, marks) => {
      const r = (await ctx.d1
        .prepare(
          `select json_extract(body, '$.symbol') as symbol, json_extract(body, '$.name') as name, json_extract(body, '$.exchange') as exchange from dataset_rows where dataset = 'universe' and run_id = ? and json_extract(body, '$.symbol') in (${marks})`,
        )
        .bind(p.run_id, ...part)
        .all()) as { results: { symbol: string; name: string; exchange: string }[] };
      return r.results;
    });
    // NSE first when a stock is on both exchanges.
    for (const r of [...rows].sort(
      (a, b) => (a.exchange === "NSE" ? -1 : 0) - (b.exchange === "NSE" ? -1 : 0),
    ))
      if (r.name && !names.has(r.symbol)) names.set(r.symbol, r.name);
  }
  // A stock the universe does not hold (or an empty universe) takes the name its facts row carries.
  const unnamed = want.filter((s) => !names.has(s));
  if (unnamed.length) {
    const f = (await ctx.d1
      .prepare("select run_id from pointers where dataset = 'facts'")
      .first()) as { run_id: string } | null;
    if (f) {
      const rows = await inChunks(unnamed, async (part, marks) => {
        const r = (await ctx.d1
          .prepare(
            `select json_extract(body, '$.symbol') as symbol, json_extract(body, '$.name') as name from dataset_rows where dataset = 'facts' and run_id = ? and json_extract(body, '$.symbol') in (${marks})`,
          )
          .bind(f.run_id, ...part)
          .all()) as { results: { symbol: string; name: string }[] };
        return r.results;
      });
      for (const r of rows) if (r.name && !names.has(r.symbol)) names.set(r.symbol, r.name);
    }
  }
  // Sector and the last month's closes, for the row's label and small chart.
  const sectors = new Map<string, string>();
  const fp = (await ctx.d1
    .prepare("select run_id from pointers where dataset = 'facts'")
    .first()) as { run_id: string } | null;
  if (fp) {
    const rows = await inChunks(want, async (part, marks) => {
      const r = (await ctx.d1
        .prepare(
          `select json_extract(body, '$.symbol') as symbol, json_extract(body, '$.sector') as sector from dataset_rows where dataset = 'facts' and run_id = ? and json_extract(body, '$.symbol') in (${marks})`,
        )
        .bind(fp.run_id, ...part)
        .all()) as { results: { symbol: string; sector: string | null }[] };
      return r.results;
    });
    for (const r of rows) if (r.sector && !sectors.has(r.symbol)) sectors.set(r.symbol, r.sector);
  }
  const sparks = new Map<string, Map<string, number>>();
  const since = new Date(ctx.now().getTime() - 50 * 86400000).toISOString().slice(0, 10);
  const recent = await inChunks(want, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select symbol, date, close from stock_history where symbol in (${marks}) and date >= ? order by date, exchange desc`,
      )
      .bind(...part, since)
      .all()) as { results: { symbol: string; date: string; close: number }[] };
    return r.results;
  });
  for (const r of recent) {
    const m = sparks.get(r.symbol) ?? new Map<string, number>();
    if (!m.has(r.date)) m.set(r.date, r.close);
    sparks.set(r.symbol, m);
  }
  const closes = new Map<string, { close: number; prev: number | null; date: string }>();
  const hist = await inChunks(want, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select h.symbol, h.close, h.prev_close, h.date from stock_history h join (select symbol, max(date) as d from stock_history where symbol in (${marks}) group by symbol) m on m.symbol = h.symbol and m.d = h.date order by h.exchange desc`,
      )
      .bind(...part)
      .all()) as {
      results: { symbol: string; close: number; prev_close: number | null; date: string }[];
    };
    return r.results;
  });
  for (const r of hist)
    if (!closes.has(r.symbol))
      closes.set(r.symbol, { close: r.close, prev: r.prev_close, date: r.date });
  const quotes = new Map<string, { price: number; prev: number | null; on: string }>();
  const q = await inChunks(want, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select symbol, price, prev_close, at, at_ms from quote_cache where symbol in (${marks})`,
      )
      .bind(...part)
      .all()) as {
      results: {
        symbol: string;
        price: number;
        prev_close: number | null;
        at: string;
        at_ms: number;
      }[];
    };
    return r.results;
  });
  const now = ctx.now().getTime();
  for (const r of q)
    if ((now - r.at_ms) / 1000 <= QUOTE_MAX_AGE_SECONDS)
      quotes.set(r.symbol, { price: r.price, prev: r.prev_close, on: r.at.slice(0, 10) });
  for (const s of want) {
    const live = quotes.get(s);
    const last = closes.get(s);
    out.set(s, {
      name: names.get(s) ?? null,
      sector: sectors.get(s) ?? null,
      spark: [...(sparks.get(s)?.values() ?? [])].slice(-30),
      price: live?.price ?? last?.close ?? null,
      prev_close: live ? live.prev : (last?.prev ?? null),
      price_on: live?.on ?? last?.date ?? null,
    });
  }
  return out;
}
