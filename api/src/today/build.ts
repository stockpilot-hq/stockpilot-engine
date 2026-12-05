// What to do today, for GET /api/today and the morning email. The stocks we hold (the latest Kite sync, read only) or watch, each with its head and
// call Part; the money rules (`money` holdcalls) turn them into Sell, Trim and Buy calls with their reasons. Below the
// calls: the filings that touch those stocks and one market line from the indices. Nothing here is a model's opinion that
// the code did not screen: the calls are the stock_call Job's, the rules are code.
import {
  type EventRow,
  type EventsPayload,
  type MarketPayload,
  marketLine,
  PAYLOAD_PART,
  payloadDataset,
  type StockCall,
  type StockHead,
  stockPart,
  type TodayCall,
  type TodayResponse,
} from "@stockpilot/contract";
import { type StockDay, todayCalls } from "../../../money/src/callline/holdcalls";
import type { Ctx } from "../app";
import { readCurrent } from "../publish/parts";
import { readOwner } from "../screenstore/owner";

/** One section's body of one stock, or null when the Part is not there. */
async function section<T>(ctx: Ctx, symbol: string, name: "head" | "call"): Promise<T | null> {
  const found = await readCurrent<{ body: T }>(ctx, "payload_stock", stockPart(symbol, name));
  return found?.body.body ?? null;
}

/** Today's calls, events and market line, built from the published Parts and the owner's small tables. */
export async function buildToday(ctx: Ctx): Promise<TodayResponse> {
  const owner = await readOwner(ctx);
  const quantity = new Map(owner.held.map((h) => [h.symbol, h.quantity]));
  const wanted = [
    ...new Set([
      ...quantity.keys(),
      ...owner.watch.filter((w) => w.kind === "stock").map((w) => w.id),
    ]),
  ].sort();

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
  const { calls, line } = todayCalls({
    stocks,
    moneyLeft: owner.money_left,
    notNow: new Set(owner.not_now.map((h) => h.symbol)),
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
    holdings_as_of: owner.held_as_of,
    events: { as_of: mine.length ? (section_?.as_of ?? null) : null, rows: mine },
    market: marketLine(market?.body.body.sections.indices),
  };
  return out;
}
