// Lists: Worth following (the lists dataset with each stock's call), the screen's counts, the watchlist, star and
// Not now. A star and a Not now are direct row writes here, with no Job row (checks/C-052-1); Not now rows end after
// a week or a month and Undo removes them (checks/C-053-1). The Job-only route gives the lists Job today's movers.
import {
  BUSY_MOVE_PCT,
  type CallView,
  type ListRow,
  type ListsResponse,
  NOT_NOW_FOR,
  NotNowRequest,
  PUBLIC_LISTS,
  StarRequest,
  type WatchlistResponse,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText } from "../app";
import { changesOf } from "../calls/change";
import { currentCall, latestCalls } from "../calls/latest";
import { answer, orPaused, traced } from "../db/paused";
import { currentPointer } from "../publish/lib";
import { readAll } from "../publish/read";
import { NO_INFO, stockInfo } from "../stocks/info";

const DAY_MS = 86400_000;

/** The close on the day each stock was added to the watchlist, or the last one before it (a weekend or holiday). A stock
 * with no history that far back has none: the screen then shows the date alone, never a guessed move. */
async function addedCloses(
  ctx: Ctx,
  items: { id: string; added_at: string }[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!items.length) return out;
  const day = new Map(items.map((i) => [i.id.toUpperCase(), i.added_at.slice(0, 10)]));
  // One indexed read per stock and exchange: the newest close on or before the day it was added, not older than 10 days
  // before it (a weekend or holiday). A tie on the same day goes to the later exchange, as the old range read did.
  const sql =
    "select symbol, exchange, date, close from stock_history where symbol = ? and exchange = ? and date <= ? and date >= ? order by date desc limit 1";
  const stocks = [...day.entries()];
  // Queries run in parallel, 20 at a time: each reads one row off the primary key.
  for (let i = 0; i < stocks.length; i += 20) {
    const got = await Promise.all(
      stocks.slice(i, i + 20).flatMap(([sym, added]) => {
        const lo = new Date(Date.parse(added) - 10 * DAY_MS).toISOString().slice(0, 10);
        return ["NSE", "BSE"].map(
          async (ex) =>
            ((await ctx.d1.prepare(sql).bind(sym, ex, added, lo).first()) ?? null) as {
              symbol: string;
              exchange: string;
              date: string;
              close: number | null;
            } | null,
        );
      }),
    );
    const best = new Map<string, { date: string; close: number }>();
    for (const row of got) {
      if (!row || row.close == null) continue;
      const cur = best.get(row.symbol);
      // The newest day wins; on the same day the later exchange (BSE), as the old range read did.
      if (!cur || row.date > cur.date || (row.date === cur.date && row.exchange === "BSE"))
        best.set(row.symbol, { date: row.date, close: row.close });
    }
    for (const [sym, v] of best) out.set(sym, v.close);
  }
  for (const i of items) {
    const v = out.get(i.id.toUpperCase());
    if (v !== undefined) out.set(i.id, v);
  }
  return out;
}

export default function routes(ctx: Ctx) {
  const app = new Hono();

  const callsOf = async (symbols: string[], rc: Ctx = ctx): Promise<Map<string, CallView>> => {
    const out = new Map<string, CallView>();
    if (!symbols.length) return out;
    const current = await latestCalls(rc, symbols);
    const shown = new Map<string, CallView>();
    for (const [symbol, rows] of current) {
      const x = currentCall(rows);
      if (x) shown.set(symbol, x);
    }
    const changes = await changesOf(rc, symbols, shown);
    for (const [symbol, x] of shown) out.set(symbol, { ...x, change: changes.get(symbol) ?? null });
    return out;
  };

  app.get("/api/lists", ctx.guard.person, async (c) => {
    // While the database refuses, the lists and names come from the Parts' KV copies and what needs the database
    // (each stock's call) is paused (db/paused.ts).
    const rc = traced(ctx);
    const symbolsOf = (r: ListRow[]) => [...new Set(r.map((x) => x.symbol))];
    // The night's part first; the old table only while no part is published (D10).
    const part = await orPaused(rc, () => readAll<ListRow>(rc, "lists"), null);
    const rows =
      part ??
      (await orPaused(
        rc,
        async () => {
          const p = await currentPointer(rc, "lists");
          return p
            ? (
                (await ctx.d1
                  .prepare(
                    "select body from dataset_rows where dataset = 'lists' and run_id = ? order by seq",
                  )
                  .bind(p.runId)
                  .all()) as { results: { body: string }[] }
              ).results.map((x) => JSON.parse(x.body) as ListRow)
            : [];
        },
        [] as ListRow[],
      ));
    const calls = await orPaused(
      rc,
      () => callsOf(symbolsOf(rows), rc),
      new Map<string, CallView>(),
    );
    const info = await orPaused(rc, () => stockInfo(rc, symbolsOf(rows)), new Map());
    const screen = await orPaused(rc, () => currentPointer(rc, "screen"), null);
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
    return answer(c, rc, out, ["lists"]);
  });

  /** What the lists Job reads (Job only): the latest screen file, the latest calls, and today's movers among the quotes we hold. */
  app.get("/api/lists/inputs", ctx.guard.ingest, async (c) => {
    const screen = await currentPointer(ctx, "screen");
    const movers = (
      (await ctx.d1
        .prepare(
          "select symbol, price, prev_close from quote_cache where prev_close is not null and prev_close > 0",
        )
        .all()) as { results: { symbol: string; price: number; prev_close: number }[] }
    ).results
      .map((q) => ({ symbol: q.symbol, move_pct: (q.price / q.prev_close - 1) * 100 }))
      .filter((q) => Math.abs(q.move_pct) >= BUSY_MOVE_PCT)
      .sort((a, b) => Math.abs(b.move_pct) - Math.abs(a.move_pct));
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
      movers,
    });
  });

  app.get("/api/watchlist", ctx.guard.person, async (c) => {
    const now = istText(ctx.now());
    // The watchlist is per-person data and is never kept in KV: while the database refuses it is paused (db/paused.ts).
    const rc = traced(ctx);
    const items = await orPaused(
      rc,
      async () =>
        (
          (await ctx.d1
            .prepare("select id, kind, name, added_at from watchlist order by added_at desc")
            .all()) as {
            results: {
              id: string;
              kind: "stock" | "fund";
              name: string | null;
              added_at: string;
            }[];
          }
        ).results,
      [] as { id: string; kind: "stock" | "fund"; name: string | null; added_at: string }[],
    );
    const stocks = items.filter((i) => i.kind === "stock").map((i) => i.id);
    const calls = await orPaused(rc, () => callsOf(stocks, rc), new Map<string, CallView>());
    const info = await orPaused(rc, () => stockInfo(rc, stocks), new Map());
    const closes = await orPaused(
      rc,
      () =>
        addedCloses(
          ctx,
          items.filter((i) => i.kind === "stock"),
        ),
      new Map<string, number>(),
    );
    const notNow = await orPaused(
      rc,
      async () =>
        (
          (await ctx.d1
            .prepare("select symbol, until, created_at from not_now where until > ? order by until")
            .bind(now)
            .all()) as { results: { symbol: string; until: string; created_at: string }[] }
        ).results,
      [] as { symbol: string; until: string; created_at: string }[],
    );
    // R29: a snooze that ended in the last week and was not set again: the row says "back from snooze".
    const back = await orPaused(
      rc,
      async () =>
        (
          (await ctx.d1
            .prepare(
              "select symbol from not_now where until <= ? and until > ? and symbol not in (select symbol from not_now where until > ?) order by symbol",
            )
            .bind(now, istText(new Date(ctx.now().getTime() - 7 * DAY_MS)), now)
            .all()) as { results: { symbol: string }[] }
        ).results.map((x) => x.symbol),
      [] as string[],
    );
    const out = {
      back_from_snooze: back,
      items: items.map((i) => {
        const v = i.kind === "stock" ? (info.get(i.id.toUpperCase()) ?? NO_INFO) : NO_INFO;
        // The name we saved when it was starred wins; else the universe's.
        return {
          ...i,
          ...v,
          name: i.name ?? v.name,
          call: calls.get(i.id) ?? null,
          added_close: closes.get(i.id) ?? null,
        };
      }),
      not_now: notNow,
    } as WatchlistResponse;
    return answer(c, rc, out, ["universe", "calls_runs"]);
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
