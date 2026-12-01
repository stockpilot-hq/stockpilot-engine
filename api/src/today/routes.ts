// GET /api/today: the day's call line (one money function, shared with the email), money left, market health, and the
// held and watched stocks grouped by their call. Money left and the portfolio are not headline items: they ride along.
import {
  BUSY_MOVE_PCT,
  callChip,
  type TodayResponse,
  type TodayStock,
  type Verdict,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { callLine } from "../../../money/src/callline/callline";
import { type Ctx, istDay, istText } from "../app";
import { changesOf } from "../calls/change";
import { currentCall, latestCalls } from "../calls/latest";
import { readDataset, warmStocks } from "../publish/read";
import { stockInfo } from "../stocks/info";

type CallRow = {
  symbol: string;
  exchange: string;
  verdict: string;
  chance: number | null;
  made_on: string;
};

/** The Today group a call chip's word belongs to. */
const GROUP_OF_CHIP = {
  sell: "sell",
  weak: "weak",
  keep: "fine_keep",
  buy: "close_to_buy",
} as const satisfies Record<
  NonNullable<ReturnType<typeof callChip>>,
  keyof TodayResponse["groups"]
>;

/** The rows a statement answers. */
const rowsOf = <T>(done: Promise<unknown>): Promise<T[]> =>
  done.then((r) => (r as { results: T[] }).results);

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/today", ctx.guard.person, async (c) => {
    const day = istDay(ctx.now());
    // Every read that does not depend on another goes out together: the owner's small tables, the night's market Part and
    // the layouts of the per-stock datasets. Then the stocks' slices and the call changes, together. A stock the Parts do
    // not cover is looked up in a last, third step. Three trips one after another at most.
    const [held, watched, hidden, budget, spent, newsRows, market] = await Promise.all([
      rowsOf<{ symbol: string }>(
        ctx.d1
          .prepare(
            `select distinct h.symbol from holdings h join (select account, source, max(snapshot_at) as at from holdings group by account, source) m on m.account = h.account and m.source = h.source and m.at = h.snapshot_at where h.kind = 'stock'`,
          )
          .all(),
      ).then((rows) => new Set(rows.map((x) => x.symbol))),
      rowsOf<{ id: string }>(
        ctx.d1.prepare("select id from watchlist where kind = 'stock'").all(),
      ).then((rows) => new Set(rows.map((x) => x.id))),
      rowsOf<{ symbol: string }>(
        ctx.d1.prepare("select symbol from not_now where until > ?").bind(istText(ctx.now())).all(),
      ).then((rows) => new Set(rows.map((x) => x.symbol))),
      ctx.d1
        .prepare("select amount_inr from money_budgets where month = ?")
        .bind(day.slice(0, 7))
        .first() as Promise<{ amount_inr: number } | null>,
      ctx.d1
        .prepare(
          "select coalesce(sum(quantity * price), 0) as s from trades where side = 'buy' and kind = 'stock' and trade_date >= ? and trade_date < ?",
        )
        .bind(`${day.slice(0, 7)}-01`, `${day.slice(0, 7)}-32`)
        .first() as Promise<{ s: number } | null>,
      // News about the company itself, from the last three days, newest first.
      rowsOf<{ symbol: string; direction: "good" | "bad" }>(
        ctx.d1
          .prepare(
            "select symbol, direction from news_impact where relation = 'self' and sector_only = 0 and direction in ('good', 'bad') and judged_at >= ? order by judged_at desc, weight desc limit 200",
          )
          .bind(istText(new Date(ctx.now().getTime() - 3 * 86400000)))
          .all(),
      ),
      // The night's market Part: one row.
      readDataset<Record<string, unknown>>(ctx, "market").then((rows) => rows[0]),
      warmStocks(ctx, ["calls_runs", "facts", "history", "universe"]),
    ] as const);
    const moneyLeft = budget ? budget.amount_inr - (spent?.s ?? 0) : null;
    const mine = (symbol: string) =>
      (held.has(symbol) || watched.has(symbol)) && !hidden.has(symbol);

    // Today is about our own stocks: only calls on what we hold or watch are read (every listed stock has a call), and a
    // company with a call on both exchanges appears once, on its NSE call.
    const wanted = [...new Set([...held, ...watched])];
    // The one call a stock shows everywhere (calls/latest.ts): the night's parts, the table only until published.
    const callsOf = latestCalls(ctx, wanted).then((current) =>
      [...current.values()].flatMap((rows) => {
        const c = currentCall(rows);
        return c ? [c as CallRow] : [];
      }),
    );
    const [calls, info, changes] = await Promise.all([
      callsOf,
      stockInfo(ctx, wanted),
      changesOf(
        ctx,
        wanted.filter(mine),
        callsOf.then(
          (rows) =>
            new Map(
              rows.map((x) => [
                x.symbol,
                { made_on: x.made_on, verdict: x.verdict as Verdict, chance: x.chance },
              ]),
            ),
        ),
      ),
    ]);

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
      const chip = callChip(x.verdict as Verdict);
      const g = chip && GROUP_OF_CHIP[chip];
      if (g && mine(x.symbol)) {
        groups[g].push(stock(x.symbol));
        grouped.add(x.symbol);
      }
    }
    // A stock we own or watch that moved a lot in a day and has no call group of its own: unusual today.
    for (const symbol of wanted) {
      const i = info.get(symbol);
      if (grouped.has(symbol) || hidden.has(symbol) || !i?.price || !i.prev_close) continue;
      if (Math.abs((i.price / i.prev_close - 1) * 100) >= BUSY_MOVE_PCT)
        groups.unusual.push(stock(symbol));
    }
    for (const g of Object.values(groups)) g.sort((a, b) => a.symbol.localeCompare(b.symbol));

    // A stock once, newest news first.
    const newsSeen = new Set<string>();
    const news = newsRows
      .filter((r) => mine(r.symbol) && !newsSeen.has(r.symbol) && newsSeen.add(r.symbol))
      .slice(0, 8);
    const verdictOf = new Map(calls.map((x) => [x.symbol, x.verdict]));

    // The night's market Part: one row.
    const parsed = market;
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
        name: info.get(r.symbol)?.name ?? null,
        verdict: verdictOf.get(r.symbol) ?? null,
        direction: r.direction,
      })),
      line_stocks: line.symbols.map(stock),
      as_of: asOf,
      stale_held: [...held]
        .filter((s) => !calls.some((x) => x.symbol === s && asOf && x.made_on >= asOf))
        .sort(),
    } as TodayResponse;
    return c.json(out);
  });

  return app;
}
