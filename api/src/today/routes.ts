// GET /api/today: the day's call line (one money function, shared with the email), money left, market health, and the
// held and watched stocks grouped by their call. Money left and the portfolio are not headline items: they ride along.
import { BUSY_MOVE_PCT, type TodayResponse, type TodayStock } from "@stockpilot/contract";
import { Hono } from "hono";
import { callLine } from "../../../money/src/callline/callline";
import { type Ctx, istDay, istText } from "../app";
import { currentPointer } from "../publish/lib";
import { stockInfo } from "../stocks/info";
import { loadCallInput } from "./callinput";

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
    const { calls, held, watched, hidden, moneyLeft } = await loadCallInput(ctx, day);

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
    const info = await stockInfo(ctx, [
      ...calls.filter((x) => mine(x.symbol)).map((x) => x.symbol),
      ...held,
      ...watched,
      ...line.symbols,
    ]);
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
    const newsRows = (
      (await ctx.d1
        .prepare(
          "select symbol, direction from news_impact where relation = 'self' and sector_only = 0 and direction in ('good', 'bad') and judged_at >= ? order by judged_at desc, weight desc limit 200",
        )
        .bind(istText(new Date(ctx.now().getTime() - 3 * 86400000)))
        .all()) as { results: { symbol: string; direction: "good" | "bad" }[] }
    ).results;
    const newsSeen = new Set<string>();
    const news = newsRows
      .filter((r) => mine(r.symbol) && !newsSeen.has(r.symbol) && newsSeen.add(r.symbol))
      .slice(0, 8);
    const newsInfo = await stockInfo(
      ctx,
      news.map((r) => r.symbol),
    );
    const verdictOf = new Map(calls.map((x) => [x.symbol, x.verdict]));

    const m = await currentPointer(ctx, "market");
    const mrow = m
      ? ((await ctx.d1
          .prepare(
            "select body from dataset_rows where dataset = 'market' and run_id = ? order by seq limit 1",
          )
          .bind(m.runId)
          .first()) as { body: string } | null)
      : null;
    const parsed = mrow ? (JSON.parse(mrow.body) as Record<string, unknown>) : null;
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
    return c.json(out);
  });

  return app;
}
