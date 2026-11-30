// A name and the newest price for each of several stocks, in one go: the lists on Today, Watchlist and Holdings
// all draw the same line. The name comes from the universe, the sector from the facts, the price and the sparkline from
// the history Parts, and for a stock the Parts do not cover, from the last close we hold (with its day). Nothing is
// guessed: a stock we know nothing about is all nulls.
import type { StockInfo } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { orPaused } from "../db/paused";
import { readCloses, readStocks } from "../publish/read";
import { latestCloses } from "./stocks";

export const NO_INFO: StockInfo = {
  name: null,
  sector: null,
  spark: [],
  price: null,
  prev_close: null,
  price_on: null,
};

const nseFirst = <T extends { exchange?: string }>(rows: T[]): T[] =>
  [...rows].sort((a, b) => (a.exchange === "NSE" ? -1 : 0) - (b.exchange === "NSE" ? -1 : 0));

export async function stockInfo(ctx: Ctx, symbols: string[]): Promise<Map<string, StockInfo>> {
  const out = new Map<string, StockInfo>();
  const want = [...new Set(symbols.map((s) => s.toUpperCase()))];
  if (!want.length) return out;
  // Three datasets, each its own pointer and slices: read side by side.
  const [uni, fac, hist] = await Promise.all([
    readStocks<{ symbol: string; name?: string; exchange?: string }>(ctx, "universe", want),
    readStocks<{ symbol: string; name?: string; sector?: string | null }>(ctx, "facts", want),
    readCloses(ctx, want),
  ]);
  const names = new Map<string, string>();
  // NSE first when a stock is on both exchanges.
  for (const r of nseFirst(uni)) if (r.name && !names.has(r.symbol)) names.set(r.symbol, r.name);
  // Facts: the sector, and the name for a stock the universe does not hold.
  const sectors = new Map<string, string>();
  for (const r of fac) {
    if (r.name && !names.has(r.symbol)) names.set(r.symbol, r.name);
    if (r.sector && !sectors.has(r.symbol)) sectors.set(r.symbol, r.sector);
  }
  // The history Parts: about 50 days of closes per stock.
  const sparks = new Map<string, Map<string, number>>();
  const closes = new Map<string, { close: number; prev: number | null; date: string }>();
  for (const r of nseFirst(hist)) {
    if (sparks.has(r.symbol)) continue;
    const m = new Map<string, number>();
    let lastAt = -1;
    r.c.forEach((v, i) => {
      if (v !== null) {
        m.set(r.dates[i] as string, v);
        lastAt = i;
      }
    });
    if (lastAt < 0) continue;
    sparks.set(r.symbol, m);
    closes.set(r.symbol, {
      close: r.c[lastAt] as number,
      prev: r.p,
      date: r.dates[lastAt] as string,
    });
  }
  // A stock the Parts hold no close for (a symbol loaded on demand): its last stored close, one primary-key read each.
  for (const r of await orPaused(
    ctx,
    () =>
      latestCloses(
        ctx.d1,
        want.filter((s) => !closes.has(s)),
      ),
    [],
  ))
    closes.set(r.symbol, { close: r.close, prev: r.prev_close, date: r.date });
  // No price fetching in the app (brief D6): the price is the last close we hold, with its day.
  for (const s of want) {
    const last = closes.get(s);
    out.set(s, {
      name: names.get(s) ?? null,
      sector: sectors.get(s) ?? null,
      spark: [...(sparks.get(s)?.values() ?? [])].slice(-30),
      price: last?.close ?? null,
      prev_close: last?.prev ?? null,
      price_on: last?.date ?? null,
    });
  }
  return out;
}
