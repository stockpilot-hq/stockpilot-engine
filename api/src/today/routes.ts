// GET /api/today: the day's call line (one money function, shared with the email), money left, market health, and the
// held and watched stocks grouped by their call. Money left and the portfolio are not headline items: they ride along.
import {
  BUSY_MOVE_PCT,
  type StockInfo,
  type TodayResponse,
  type TodayStock,
  type Verdict,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { callLine } from "../../../money/src/callline/callline";
import { type Ctx, istDay, istText } from "../app";
import { changesOf } from "../calls/change";
import { currentCall, latestCalls } from "../calls/latest";
import { answer, orPaused, traced } from "../db/paused";
import { currentPointer } from "../publish/lib";
import { readAll } from "../publish/read";
import { stockInfo } from "../stocks/info";

type CallRow = {
  symbol: string;
  exchange: string;
  verdict: string;
  chance: number | null;
  made_on: string;
};

const GROUP: Record<string, keyof TodayResponse["groups"]> = {
  Sell: "sell",
  Weak: "weak",
  Trim: "weak",
  Hold: "fine_keep",
  Watch: "close_to_buy",
  Buy: "close_to_buy",
};

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/today", ctx.guard.person, async (c) => {
    const day = istDay(ctx.now());
    // While the database refuses, what needs it (our stocks, calls, news, the budget) is paused and the rest still
    // answers from the Parts' KV copies (db/paused.ts). `rc` is this request's Ctx.
    const rc = traced(ctx);
    const held = new Set(
      await orPaused(
        rc,
        async () =>
          (
            (await ctx.d1
              .prepare(
                `select distinct h.symbol from holdings h join (select account, source, max(snapshot_at) as at from holdings group by account, source) m on m.account = h.account and m.source = h.source and m.at = h.snapshot_at where h.kind = 'stock'`,
              )
              .all()) as { results: { symbol: string }[] }
          ).results.map((x) => x.symbol),
        [] as string[],
      ),
    );
    const watched = new Set(
      await orPaused(
        rc,
        async () =>
          (
            (await ctx.d1.prepare("select id from watchlist where kind = 'stock'").all()) as {
              results: { id: string }[];
            }
          ).results.map((x) => x.id),
        [] as string[],
      ),
    );
    // Today is about our own stocks: only calls on what we hold or watch are read (every listed stock has a call), and a
    // company with a call on both exchanges appears once, on its NSE call.
    const wanted = [...new Set([...held, ...watched])];
    // The one call a stock shows everywhere (calls/latest.ts): the night's parts, the table only until published.
    const current = await orPaused(
      rc,
      () => latestCalls(rc, wanted),
      new Map<
        string,
        Awaited<ReturnType<typeof latestCalls>> extends Map<string, infer V> ? V : never
      >(),
    );
    const calls: CallRow[] = [...current.values()].flatMap((rows) => {
      const c = currentCall(rows);
      return c ? [c] : [];
    });
    const hidden = new Set(
      await orPaused(
        rc,
        async () =>
          (
            (await ctx.d1
              .prepare("select symbol from not_now where until > ?")
              .bind(istText(ctx.now()))
              .all()) as { results: { symbol: string }[] }
          ).results.map((x) => x.symbol),
        [] as string[],
      ),
    );
    const budget = await orPaused(
      rc,
      async () =>
        (await ctx.d1
          .prepare("select amount_inr from money_budgets where month = ?")
          .bind(day.slice(0, 7))
          .first()) as { amount_inr: number } | null,
      null,
    );
    const spent = await orPaused(
      rc,
      async () =>
        (await ctx.d1
          .prepare(
            "select coalesce(sum(quantity * price), 0) as s from trades where side = 'buy' and kind = 'stock' and trade_date >= ? and trade_date < ?",
          )
          .bind(`${day.slice(0, 7)}-01`, `${day.slice(0, 7)}-32`)
          .first()) as { s: number } | null,
      null,
    );
    const moneyLeft = budget ? budget.amount_inr - (spent?.s ?? 0) : null;

    const line = callLine({
      calls: calls.map((x) => ({
        symbol: x.symbol,
        verdict: x.verdict,
        chance: x.chance,
        madeOn: x.made_on,
      })),
      held,
      moneyLeft,
      notNow: hidden,
    });
    const mine = (symbol: string) =>
      (held.has(symbol) || watched.has(symbol)) && !hidden.has(symbol);
    const info = await orPaused(
      rc,
      () =>
        stockInfo(rc, [
          ...calls.filter((x) => mine(x.symbol)).map((x) => x.symbol),
          ...held,
          ...watched,
          ...line.symbols,
        ]),
      new Map<string, StockInfo>(),
    );
    const changes = await orPaused(
      rc,
      () =>
        changesOf(
          rc,
          [...calls.filter((x) => mine(x.symbol)).map((x) => x.symbol), ...line.symbols],
          new Map(
            calls.map((x) => [
              x.symbol,
              { made_on: x.made_on, verdict: x.verdict as Verdict, chance: x.chance },
            ]),
          ),
        ),
      new Map<
        string,
        Awaited<ReturnType<typeof changesOf>> extends Map<string, infer V> ? V : never
      >(),
    );
    const chanceOf = new Map(calls.map((x) => [x.symbol, x.chance]));
    const stock = (symbol: string): TodayStock => ({
      symbol,
      chance: chanceOf.get(symbol) ?? null,
      held: held.has(symbol),
      name: null,
      sector: null,
      spark: [],
      price: null,
      prev_close: null,
      price_on: null,
      change: changes.get(symbol) ?? null,
      ...info.get(symbol),
    });
    const groups: TodayResponse["groups"] = {
      sell: [],
      weak: [],
      fine_keep: [],
      close_to_buy: [],
      unusual: [],
    };
    const grouped = new Set<string>();
    for (const x of calls) {
      const g = GROUP[x.verdict];
      if (g && mine(x.symbol)) {
        groups[g].push(stock(x.symbol));
        grouped.add(x.symbol);
      }
    }
    // A stock we own or watch that moved a lot in a day and has no call group of its own: unusual today.
    for (const symbol of new Set([...held, ...watched])) {
      const i = info.get(symbol);
      if (grouped.has(symbol) || hidden.has(symbol) || !i?.price || !i.prev_close) continue;
      if (Math.abs((i.price / i.prev_close - 1) * 100) >= BUSY_MOVE_PCT)
        groups.unusual.push(stock(symbol));
    }
    for (const g of Object.values(groups)) g.sort((a, b) => a.symbol.localeCompare(b.symbol));

    // News about the company itself, on stocks we hold or watch, from the last three days (a stock once, newest first).
    const newsRows = await orPaused(
      rc,
      async () =>
        (
          (await ctx.d1
            .prepare(
              "select symbol, direction from news_impact where relation = 'self' and sector_only = 0 and direction in ('good', 'bad') and judged_at >= ? order by judged_at desc, weight desc limit 200",
            )
            .bind(istText(new Date(ctx.now().getTime() - 3 * 86400000)))
            .all()) as { results: { symbol: string; direction: "good" | "bad" }[] }
        ).results,
      [] as { symbol: string; direction: "good" | "bad" }[],
    );
    const newsSeen = new Set<string>();
    const news = newsRows
      .filter((r) => mine(r.symbol) && !newsSeen.has(r.symbol) && newsSeen.add(r.symbol))
      .slice(0, 8);
    const newsInfo = await orPaused(
      rc,
      () =>
        stockInfo(
          rc,
          news.map((r) => r.symbol),
        ),
      new Map<string, StockInfo>(),
    );
    const verdictOf = new Map(calls.map((x) => [x.symbol, x.verdict]));

    const m = await orPaused(rc, () => currentPointer(rc, "market"), null);
    // The night's part first (its KV copy while the database refuses); the old table only while no part is published (D10).
    const mpart = m
      ? ((await orPaused(rc, () => readAll<Record<string, unknown>>(rc, "market"), null))?.[0] ??
        null)
      : null;
    const mrow =
      m && !mpart
        ? await orPaused(
            rc,
            async () =>
              (await ctx.d1
                .prepare(
                  "select body from dataset_rows where dataset = 'market' and run_id = ? order by seq limit 1",
                )
                .bind(m.runId)
                .first()) as { body: string } | null,
            null,
          )
        : null;
    const parsed = mpart ?? (mrow ? (JSON.parse(mrow.body) as Record<string, unknown>) : null);
    const asOf = calls.reduce<string | null>((a, x) => (a && a > x.made_on ? a : x.made_on), null);
    const out = {
      call_line: line,
      money_left_inr: moneyLeft,
      market: parsed
        ? {
            ...parsed,
            sentences: JSON.parse(String(parsed.sentences_json)),
            sentences_json: undefined,
          }
        : null,
      groups,
      news: news.map((r) => ({
        symbol: r.symbol,
        name: newsInfo.get(r.symbol)?.name ?? null,
        verdict: verdictOf.get(r.symbol) ?? null,
        direction: r.direction,
      })),
      line_stocks: line.symbols.map(stock),
      as_of: asOf,
      stale_held: [...held]
        .filter((s) => !calls.some((x) => x.symbol === s && asOf && x.made_on >= asOf))
        .sort(),
    } as TodayResponse;
    return answer(c, rc, out, ["market", "calls_runs"]);
  });

  return app;
}
