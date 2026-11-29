// A name and the newest price for each of several stocks, in one go: the lists on Today, Watchlist and Holdings
// all draw the same line. The name comes from the universe, the price from a fresh quote when there is one, else
// from the last close we hold (with its day). Nothing is guessed: a stock we know nothing about is all nulls.
import { QUOTE_MAX_AGE_SECONDS, type StockInfo } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { inChunks } from "../db/chunk";
import { readStocks } from "../publish/read";
import { latestCloses } from "./stocks";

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
  // The index is named: D1 otherwise picks the primary key and reads the whole run (SQLite here does not).
  const uni = await readStocks<{ symbol: string; name?: string; exchange?: string }>(
    ctx,
    "universe",
    want,
  );
  const p = uni
    ? null
    : ((await ctx.d1.prepare("select run_id from pointers where dataset = 'universe'").first()) as {
        run_id: string;
      } | null);
  if (uni) {
    for (const r of [...uni].sort(
      (a, b) => (a.exchange === "NSE" ? -1 : 0) - (b.exchange === "NSE" ? -1 : 0),
    ))
      if (r.name && !names.has(r.symbol)) names.set(r.symbol, r.name);
  } else if (p) {
    const rows = await inChunks(want, async (part, marks) => {
      const r = (await ctx.d1
        .prepare(
          `select json_extract(body, '$.symbol') as symbol, json_extract(body, '$.name') as name, json_extract(body, '$.exchange') as exchange from dataset_rows indexed by dataset_rows_universe_symbol where dataset = 'universe' and run_id = ? and json_extract(body, '$.symbol') in (${marks})`,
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
  // Facts rows (read by the symbol index): the sector, and the name for a stock the universe does not hold.
  const sectors = new Map<string, string>();
  const fac = await readStocks<{ symbol: string; name?: string; sector?: string | null }>(
    ctx,
    "facts",
    want,
  );
  const fp = fac
    ? null
    : ((await ctx.d1.prepare("select run_id from pointers where dataset = 'facts'").first()) as {
        run_id: string;
      } | null);
  if (fac) {
    for (const r of fac) {
      if (r.name && !names.has(r.symbol)) names.set(r.symbol, r.name);
      if (r.sector && !sectors.has(r.symbol)) sectors.set(r.symbol, r.sector);
    }
  } else if (fp) {
    const rows = await inChunks(want, async (part, marks) => {
      const r = (await ctx.d1
        .prepare(
          `select json_extract(body, '$.symbol') as symbol, json_extract(body, '$.name') as name, json_extract(body, '$.sector') as sector from dataset_rows indexed by dataset_rows_facts_symbol where dataset = 'facts' and run_id = ? and json_extract(body, '$.symbol') in (${marks})`,
        )
        .bind(fp.run_id, ...part)
        .all()) as { results: { symbol: string; name: string; sector: string | null }[] };
      return r.results;
    });
    for (const r of rows) {
      if (r.name && !names.has(r.symbol)) names.set(r.symbol, r.name);
      if (r.sector && !sectors.has(r.symbol)) sectors.set(r.symbol, r.sector);
    }
  }
  const sparks = new Map<string, Map<string, number>>();
  const since = new Date(ctx.now().getTime() - 50 * 86400000).toISOString().slice(0, 10);
  const recent = await inChunks(want, async (part, marks) => {
    const r = (await ctx.d1
      .prepare(
        `select symbol, date, close, prev_close from stock_history where symbol in (${marks}) and date >= ? order by date, exchange desc`,
      )
      .bind(...part, since)
      .all()) as {
      results: { symbol: string; date: string; close: number; prev_close: number | null }[];
    };
    return r.results;
  });
  const closes = new Map<string, { close: number; prev: number | null; date: string }>();
  for (const r of recent) {
    const m = sparks.get(r.symbol) ?? new Map<string, number>();
    if (!m.has(r.date)) m.set(r.date, r.close);
    sparks.set(r.symbol, m);
    // Rows come oldest first, NSE first within a day: the last day wins, NSE on a tie.
    const c = closes.get(r.symbol);
    if (!c || r.date > c.date)
      closes.set(r.symbol, { close: r.close, prev: r.prev_close, date: r.date });
  }
  // A stock with no day in the window still shows its last close, from two primary-key reads.
  for (const r of await latestCloses(
    ctx.d1,
    want.filter((s) => !closes.has(s)),
  ))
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
