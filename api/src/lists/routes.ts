// Lists: Worth following (the lists dataset with each stock's call), the screen's counts, the watchlist, star and
// Not now. A star and a Not now are direct row writes here, with no Job row (checks/C-052-1); Not now rows end after
// a week or a month and Undo removes them (checks/C-053-1).
import {
  type CallView,
  type ListRow,
  type ListsResponse,
  NOT_NOW_FOR,
  NotNowRequest,
  PUBLIC_LISTS,
  StarRequest,
  type WatchItem,
  type WatchlistResponse,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText } from "../app";
import { changesFrom, storedPairs } from "../calls/change";
import { currentCall, latestCalls, latestCallsFrom, readCallParts } from "../calls/latest";
import { currentPointer } from "../publish/lib";
import { readDataset, warmStocks } from "../publish/read";
import { INFO_DATASETS, NO_INFO, readInfoParts, stockInfo, stockInfoFrom } from "../stocks/info";

const DAY_MS = 86400_000;

/** The part of a call a Watchlist row draws: where it was made, the verdict, the chance and what changed. */
const slimCall = (c: CallView | undefined): WatchItem["call"] =>
  c
    ? { exchange: c.exchange, verdict: c.verdict, chance: c.chance, change: c.change ?? null }
    : null;

/** The close on the day each stock was added to the watchlist, or the last one before it (a weekend or holiday). A stock
 * with no history that far back has none: the screen then shows the date alone, never a guessed move. */
async function addedCloses(
  ctx: Ctx,
  items: { id: string; added_at: string }[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!items.length) return out;
  // The newest close on or before the day it was added, not older than 10 days before it (a weekend or holiday). A tie
  // on the same day goes to the later exchange (BSE), as the old range read did.
  const sql =
    "select symbol, exchange, date, close from stock_history where symbol = ? and exchange = ? and date <= ? and date >= ? and close is not null order by date desc limit 1";
  const stocks = [...new Map(items.map((i) => [i.id.toUpperCase(), i.added_at.slice(0, 10)]))];
  const parts: (typeof stocks)[] = [];
  for (let i = 0; i < stocks.length; i += 40) parts.push(stocks.slice(i, i + 40));
  // One batch (one round trip) per 40 stocks, the batches side by side: the trips do not grow with the list.
  const got = await Promise.all(
    parts.map(
      async (part) =>
        (await ctx.d1.batch(
          part.flatMap(([sym, added]) => {
            const lo = new Date(Date.parse(added) - 10 * DAY_MS).toISOString().slice(0, 10);
            return ["NSE", "BSE"].map((ex) => ctx.d1.prepare(sql).bind(sym, ex, added, lo));
          }),
        )) as { results: { symbol: string; exchange: string; date: string; close: number }[] }[],
    ),
  );
  const best = new Map<string, { date: string; close: number }>();
  for (const res of got)
    for (const r of res) {
      const row = r.results[0];
      if (!row) continue;
      const cur = best.get(row.symbol);
      if (!cur || row.date > cur.date || (row.date === cur.date && row.exchange === "BSE"))
        best.set(row.symbol, { date: row.date, close: row.close });
    }
  for (const i of items) {
    const v = best.get(i.id.toUpperCase());
    if (v !== undefined) out.set(i.id, v.close);
  }
  return out;
}

export default function routes(ctx: Ctx) {
  const app = new Hono();

  /** The calls a screen shows, with their change marks, from the night's parts and the stored pairs. */
  const viewsOf = (
    symbols: string[],
    current: Map<string, CallView[]>,
    pairs: Awaited<ReturnType<typeof storedPairs>>,
  ): Map<string, CallView> => {
    const out = new Map<string, CallView>();
    const shown = new Map<string, CallView>();
    for (const [symbol, rows] of current) {
      const x = currentCall(rows);
      if (x) shown.set(symbol, x);
    }
    const changes = changesFrom(ctx, symbols, pairs, shown);
    for (const [symbol, x] of shown) out.set(symbol, { ...x, change: changes.get(symbol) ?? null });
    return out;
  };

  const callsOf = async (symbols: string[]): Promise<Map<string, CallView>> => {
    if (!symbols.length) return new Map();
    // The stored pairs for the change marks do not wait for the night's parts: both reads start together.
    const [current, pairs] = await Promise.all([
      latestCalls(ctx, symbols),
      storedPairs(ctx, symbols),
    ]);
    return viewsOf(symbols, current, pairs);
  };

  app.get("/api/lists", ctx.guard.person, async (c) => {
    const symbolsOf = (r: ListRow[]) => [...new Set(r.map((x) => x.symbol))];
    const rows = await readDataset<ListRow>(ctx, "lists");
    const calls = await callsOf(symbolsOf(rows));
    const info = await stockInfo(ctx, symbolsOf(rows));
    const screen = await currentPointer(ctx, "screen");
    const analysed = Number(screen?.summary.analysed);
    const passed = Number(screen?.summary.passed);
    const out: ListsResponse = {
      counts:
        screen && Number.isFinite(analysed) && Number.isFinite(passed)
          ? { analysed, passed, as_of: screen.asOf }
          : null,
      lists: PUBLIC_LISTS.map((list) => {
        const mine = rows.filter((r) => r.list === list).sort((a, b) => a.position - b.position);
        return {
          list,
          updated_at: mine.reduce<ListRow["updated_at"] | null>(
            (m, r) => (m && m > r.updated_at ? m : r.updated_at),
            null,
          ),
          rows: mine.map((r) => ({
            ...r,
            ...(info.get(r.symbol.toUpperCase()) ?? NO_INFO),
            call: calls.get(r.symbol) ?? null,
          })),
        };
      }),
    };
    return c.json(out);
  });

  /** What the lists Job reads (Job only): the latest screen file, and the latest calls. */
  app.get("/api/lists/inputs", ctx.guard.ingest, async (c) => {
    const screen = await currentPointer(ctx, "screen");
    const calls = (
      (await ctx.d1
        .prepare(
          "select c.symbol, c.exchange, c.verdict, c.chance from calls c join (select exchange, symbol, max(made_on) as m from calls group by exchange, symbol) l on l.exchange = c.exchange and l.symbol = c.symbol and l.m = c.made_on where c.horizon_days = 63",
        )
        .all()) as {
        results: { symbol: string; exchange: string; verdict: string; chance: number | null }[];
      }
    ).results;
    return c.json({
      screen: screen?.file ? { file: `/data/${screen.file}`, as_of: screen.asOf } : null,
      calls,
    });
  });

  app.get("/api/watchlist", ctx.guard.person, async (c) => {
    const now = istText(ctx.now());
    // The three small owner reads start together; every read that needs the stocks starts together after them.
    // The layouts of the per-stock datasets are read in the same first step.
    const [{ results: items }, { results: notNow }, { results: backRows }] = await Promise.all([
      ctx.d1
        .prepare("select id, kind, name, added_at from watchlist order by added_at desc")
        .all() as Promise<{
        results: { id: string; kind: "stock" | "fund"; name: string | null; added_at: string }[];
      }>,
      ctx.d1
        .prepare("select symbol, until, created_at from not_now where until > ? order by until")
        .bind(now)
        .all() as Promise<{ results: { symbol: string; until: string; created_at: string }[] }>,
      // R29: a snooze that ended in the last week and was not set again: the row says "back from snooze".
      ctx.d1
        .prepare(
          "select symbol from not_now where until <= ? and until > ? and symbol not in (select symbol from not_now where until > ?) order by symbol",
        )
        .bind(now, istText(new Date(ctx.now().getTime() - 7 * DAY_MS)), now)
        .all() as Promise<{ results: { symbol: string }[] }>,
      warmStocks(ctx, ["calls_runs", ...INFO_DATASETS]),
    ]);
    const back = backRows.map((x) => x.symbol);
    const stockItems = items.filter((i) => i.kind === "stock");
    const stocks = stockItems.map((i) => i.id);
    // Wave one: the slices of the Parts, whose layouts the first step already holds.
    const [callParts, infoParts] = await Promise.all([
      readCallParts(ctx, stocks),
      readInfoParts(ctx, stocks),
    ]);
    // Wave two: the stored rows for the few stocks the Parts do not cover (none when the Parts hold them all), the
    // stored calls for the change marks and the added closes, together. Three trips deep whatever the list's length.
    const [current, info, pairs, closes] = await Promise.all([
      latestCallsFrom(ctx, stocks, callParts),
      stockInfoFrom(ctx, stocks, infoParts),
      storedPairs(ctx, stocks),
      addedCloses(ctx, stockItems),
    ]);
    const calls = viewsOf(stocks, current, pairs);
    const out = {
      back_from_snooze: back,
      items: items.map((i) => {
        const v = i.kind === "stock" ? (info.get(i.id.toUpperCase()) ?? NO_INFO) : NO_INFO;
        // The name we saved when it was starred wins; else the universe's.
        return {
          ...i,
          ...v,
          name: i.name ?? v.name,
          call: slimCall(calls.get(i.id)),
          added_close: closes.get(i.id) ?? null,
        };
      }),
      not_now: notNow,
    } as WatchlistResponse;
    return c.json(out);
  });

  app.post("/api/watchlist", ctx.guard.person, async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const req = StarRequest.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const id = req.data.kind === "stock" ? req.data.id.toUpperCase() : req.data.id;
    await ctx.d1
      .prepare("insert or ignore into watchlist (id, kind, name, added_at) values (?, ?, ?, ?)")
      .bind(id, req.data.kind, req.data.name ?? null, istText(ctx.now()))
      .run();
    return c.json({ id, starred: true });
  });

  /** Un-star; the screen's Undo is a second POST. */
  app.delete("/api/watchlist/:id", ctx.guard.person, async (c) => {
    const raw = c.req.param("id");
    await ctx.d1
      .prepare("delete from watchlist where id = ? or id = ?")
      .bind(raw, raw.toUpperCase())
      .run();
    return c.json({ id: raw, starred: false });
  });

  app.post("/api/not-now", ctx.guard.person, async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const req = NotNowRequest.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const now = ctx.now();
    const symbol = req.data.symbol.toUpperCase();
    const until = istText(new Date(now.getTime() + NOT_NOW_FOR[req.data.for] * DAY_MS));
    await ctx.d1
      .prepare(
        "insert into not_now (symbol, until, created_at) values (?, ?, ?) on conflict(symbol) do update set until = excluded.until, created_at = excluded.created_at",
      )
      .bind(symbol, until, istText(now))
      .run();
    return c.json({ symbol, until });
  });

  /** Undo removes the Not now row. */
  app.delete("/api/not-now/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    await ctx.d1.prepare("delete from not_now where symbol = ?").bind(symbol).run();
    return c.json({ symbol, hidden: false });
  });

  return app;
}
