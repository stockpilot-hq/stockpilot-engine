// GET /api/today: what to do today. The stocks we hold (the latest Kite sync, read only) or watch, each with its head and
// call Part; the money rules (`money` holdcalls) turn them into Sell, Trim and Buy calls with their reasons. Below the
// calls: the filings that touch those stocks and one market line from the indices. Nothing here is a model's opinion that
// the code did not screen: the calls are the stock_call Job's, the rules are code.
import {
  type EventRow,
  type EventsPayload,
  type MarketPayload,
  PAYLOAD_PART,
  payloadDataset,
  type StockCall,
  type StockHead,
  stockPart,
  type TodayCall,
  type TodayResponse,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type StockDay, todayCalls } from "../../../money/src/callline/holdcalls";
import { type Ctx, istDay, istText } from "../app";
import { readCurrent } from "../publish/parts";
import { marketLine } from "./marketline";

const rowsOf = <T>(done: Promise<unknown>): Promise<T[]> =>
  done.then((r) => (r as { results: T[] }).results);

/** One section's body of one stock, or null when the Part is not there. */
async function section<T>(ctx: Ctx, symbol: string, name: "head" | "call"): Promise<T | null> {
  const found = await readCurrent<{ body: T }>(ctx, "payload_stock", stockPart(symbol, name));
  return found?.body.body ?? null;
}

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/today", ctx.guard.person, async (c) => {
    const day = istDay(ctx.now());
    const [holdings, watched, hidden, budget, spent] = await Promise.all([
      rowsOf<{ symbol: string; quantity: number; snapshot_at: string }>(
        ctx.d1
          .prepare(
            `select h.symbol, h.quantity, h.snapshot_at from holdings h join (select account, source, max(snapshot_at) as at from holdings group by account, source) m on m.account = h.account and m.source = h.source and m.at = h.snapshot_at where h.kind = 'stock'`,
          )
          .all(),
      ),
      rowsOf<{ id: string }>(ctx.d1.prepare("select id from watchlist where kind = 'stock'").all()),
      rowsOf<{ symbol: string }>(
        ctx.d1.prepare("select symbol from not_now where until > ?").bind(istText(ctx.now())).all(),
      ),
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
    ]);
    const quantity = new Map<string, number>();
    for (const h of holdings) quantity.set(h.symbol, (quantity.get(h.symbol) ?? 0) + h.quantity);
    const holdingsAsOf = holdings.reduce<string | null>(
      (a, h) => (a && a > h.snapshot_at ? a : h.snapshot_at),
      null,
    );
    const wanted = [...new Set([...quantity.keys(), ...watched.map((w) => w.id)])].sort();

    // Each stock's head and call Part, side by side; a stock with no head (no price) is not shown.
    const [parts, events, market] = await Promise.all([
      Promise.all(
        wanted.map(async (symbol) => ({
          symbol,
          head: await section<StockHead>(ctx, symbol, "head"),
          call: await section<StockCall>(ctx, symbol, "call"),
        })),
      ),
      readCurrent<EventsPayload>(ctx, payloadDataset("events"), PAYLOAD_PART),
      readCurrent<MarketPayload>(ctx, payloadDataset("market"), PAYLOAD_PART),
    ]);
    const known = parts.filter((p): p is typeof p & { head: StockHead } => p.head !== null);
    const stocks: StockDay[] = known.map((p) => ({
      symbol: p.symbol,
      verdict: p.call?.verdict ?? "No view yet",
      chance: p.call?.chance ?? null,
      price: p.head.close,
      stopAt: p.call?.sell_at_once_at ?? null,
      held: quantity.has(p.symbol) ? { quantity: quantity.get(p.symbol) as number } : null,
    }));
    const moneyLeft = budget ? budget.amount_inr - (spent?.s ?? 0) : null;
    const { calls, line } = todayCalls({
      stocks,
      moneyLeft,
      notNow: new Set(hidden.map((h) => h.symbol)),
    });

    const byHead = new Map(known.map((p) => [p.symbol, p.head]));
    const rows: TodayCall[] = calls.map((x) => {
      const h = byHead.get(x.symbol) as StockHead;
      return {
        symbol: x.symbol,
        name: h.name,
        action: x.action,
        chance: x.chance,
        held: quantity.has(x.symbol),
        price: h.close,
        prev_close: h.prev_close,
        price_on: h.as_of,
        why: x.why,
      };
    });

    // Filings of the stocks we hold or watch (their ISINs are in the heads), newest first.
    const ours = new Set(known.map((p) => p.head.isin));
    const section_ = events?.body.body.sections.events;
    const mine: EventRow[] = (section_?.events ?? [])
      .filter((e) => ours.has(e.isin))
      .sort((a, b) =>
        a.disclosed_at < b.disclosed_at ? 1 : a.disclosed_at > b.disclosed_at ? -1 : 0,
      );

    const out: TodayResponse = {
      line,
      calls: rows,
      as_of: known.reduce<string | null>(
        (a, p) => (p.call && (!a || p.call.as_of > a) ? p.call.as_of : a),
        null,
      ),
      holdings_as_of: holdingsAsOf ? holdingsAsOf.slice(0, 10) : null,
      events: { as_of: mine.length ? (section_?.as_of ?? null) : null, rows: mine },
      market: marketLine(market?.body.body.sections.indices),
    };
    return c.json(out);
  });

  return app;
}
