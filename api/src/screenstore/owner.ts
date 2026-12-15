// The owner's small tables as the browser needs them (`OwnerData`): watchlist, holdings, hidden stocks, never-shown stocks, money left. One read for the
// owner-data call and for the morning email's Today build.
import { type OwnerData, stockIndex } from "@stockpilot/contract";
import { type Ctx, istDay, istText } from "../app";
import { latestHoldings } from "../portfolio/store";

const WEEK_MS = 7 * 86400_000;
type Rows<T> = Promise<{ results: T[] }>;

/** `person` is whose marks seen to read; the morning email reads for the owner. */
export async function readOwner(ctx: Ctx, person = "owner"): Promise<OwnerData> {
  const now = istText(ctx.now());
  const month = istDay(ctx.now()).slice(0, 7);
  const [watch, notNow, never, back, holdings, budget, spent, seen] = await Promise.all([
    ctx.d1
      .prepare("select id, kind, name, isin, added_at from watchlist order by added_at desc")
      .all() as Rows<OwnerData["watch"][number]>,
    ctx.d1
      .prepare("select symbol, isin, until, created_at from not_now where until > ? order by until")
      .bind(now)
      .all() as Rows<OwnerData["not_now"][number]>,
    ctx.d1
      .prepare("select symbol, isin, created_at from never_show order by created_at")
      .all() as Rows<OwnerData["never_show"][number]>,
    // A snooze that ended in the last week and was not set again: the row says "back from snooze".
    ctx.d1
      .prepare(
        "select symbol from not_now where until <= ? and until > ? and symbol not in (select symbol from not_now where until > ?) order by symbol",
      )
      .bind(now, istText(new Date(ctx.now().getTime() - WEEK_MS)), now)
      .all() as Rows<{ symbol: string }>,
    latestHoldings(ctx),
    ctx.d1
      .prepare("select amount_inr from money_budgets where month = ?")
      .bind(month)
      .first() as Promise<{ amount_inr: number } | null>,
    ctx.d1
      .prepare(
        "select coalesce(sum(quantity * price), 0) as s from trades where side = 'buy' and kind = 'stock' and trade_date >= ? and trade_date < ?",
      )
      .bind(`${month}-01`, `${month}-32`)
      .first() as Promise<{ s: number } | null>,
    ctx.d1
      .prepare(
        "select row_key, max(run_id) as run from mark_seen where person = ? group by row_key",
      )
      .bind(person)
      .all() as Rows<{ row_key: string; run: string }>,
  ]);
  const held = stockIndex<OwnerData["held"][number]>(); // one stock, whatever its ticker was on each account
  const heldRows: OwnerData["held"] = [];
  let heldAsOf: string | null = null;
  for (const h of holdings) {
    if (h.kind !== "stock") continue;
    const symbol = String(h.symbol);
    const isin = (h.isin as string | null) ?? null;
    let row = held.find({ symbol, isin });
    if (!row) {
      row = { symbol, isin, quantity: 0 };
      held.add(row);
      heldRows.push(row);
    }
    row.quantity += Number(h.quantity);
    const at = String(h.snapshot_at).slice(0, 10);
    if (!heldAsOf || at > heldAsOf) heldAsOf = at;
  }
  return {
    watch: watch.results,
    held: heldRows,
    held_as_of: heldAsOf,
    not_now: notNow.results,
    never_show: never.results,
    back_from_snooze: back.results.map((r) => r.symbol),
    marks_seen: Object.fromEntries(seen.results.map((r) => [r.row_key, r.run])),
    money_left: budget ? budget.amount_inr - (spent?.s ?? 0) : null,
  };
}
