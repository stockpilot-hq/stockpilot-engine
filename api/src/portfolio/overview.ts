// The Holdings screen's one read (spec 293, #308), in three round trips at most: (1) the owner's small tables and the
// layouts of the Parts, side by side; (2) the slices of those Parts for the held stocks, and the US closes of any RSUs;
// (3) the stored fallbacks for a stock the Parts do not cover. A figure with no source is null, never zero: the screen
// says why it is blank.
import {
  BUSY_MOVE_PCT,
  type HoldingCall,
  type HoldingQuote,
  type OverviewResponse,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { currentCall, latestCalls } from "../calls/latest";
import { readList, warmStocks } from "../publish/read";
import { stockInfo } from "../stocks/info";
import { mixOf } from "./mix";
import { all, budgetRows, latestHoldings, outsideHoldings, type Row, spentIn } from "./store";

const CHIP: Record<string, HoldingCall["chip"]> = {
  Sell: "sell",
  Weak: "weak",
  Trim: "weak",
  Hold: "keep",
  Watch: "buy",
  Buy: "buy",
};

/** The owner's own tables, read only for the owner (the budget and the target mix are theirs alone, C-057-1). */
async function ownerTables(ctx: Ctx, month: string) {
  const [budget, spent, mix, fx, funds] = await Promise.all([
    budgetRows(ctx),
    spentIn(ctx, month),
    all(ctx, "select asset_class, share from money_mix"),
    all(ctx, "select usd_inr from fx_rates order by day desc limit 1"),
    // The funds Part prices a held fund (its NAV and category): one trip, `meta` and `all` asked together.
    readList<Row>(ctx, "funds").then((l) => l.rows),
  ]);
  return { budget, spent, mix, funds, usdInr: (fx[0]?.usd_inr as number | undefined) ?? null };
}

export async function readOverview(
  ctx: Ctx,
  opts: { month: string; owner: boolean },
): Promise<OverviewResponse> {
  const [held, outside, own] = await Promise.all([
    latestHoldings(ctx),
    outsideHoldings(ctx),
    opts.owner ? ownerTables(ctx, opts.month) : Promise.resolve(null),
    warmStocks(ctx, ["universe", "facts", "history", "calls_runs"]),
  ]);
  const symbols = [...new Set(held.filter((h) => h.kind === "stock").map((h) => String(h.symbol)))];
  const rsus = [...new Set(held.filter((h) => h.kind === "rsu").map((h) => String(h.symbol)))];
  const [info, current, usRows] = await Promise.all([
    stockInfo(ctx, symbols),
    latestCalls(ctx, symbols),
    own
      ? Promise.all(
          rsus.map((s) =>
            all(ctx, "select close from us_prices where symbol = ? order by date desc limit 1", s),
          ),
        )
      : Promise.resolve([]),
  ]);

  const quotes: HoldingQuote[] = symbols.map((symbol) => {
    const i = info.get(symbol);
    return {
      symbol,
      name: i?.name ?? null,
      sector: i?.sector ?? null,
      price: i?.price ?? null,
      prev_close: i?.prev_close ?? null,
      price_on: i?.price_on ?? null,
    };
  });
  const calls: HoldingCall[] = [];
  let callsAsOf: string | null = null;
  for (const symbol of symbols) {
    const c = currentCall(current.get(symbol) ?? []);
    if (!c) continue;
    if (callsAsOf === null || c.made_on > callsAsOf) callsAsOf = c.made_on;
    const chip = CHIP[c.verdict];
    if (chip) calls.push({ symbol, chip, chance: c.chance });
  }
  // A held stock with no call that moved a lot in a day is worth a look: the "unusual today" chip.
  const called = new Set(calls.map((c) => c.symbol));
  for (const q of quotes)
    if (
      !called.has(q.symbol) &&
      q.price &&
      q.prev_close &&
      Math.abs((q.price / q.prev_close - 1) * 100) >= BUSY_MOVE_PCT
    )
      calls.push({ symbol: q.symbol, chip: "watch", chance: null });

  return {
    holdings: held.map((r) => ({ ...r, isin: r.isin ?? null })) as OverviewResponse["holdings"],
    quotes,
    calls,
    calls_as_of: callsAsOf,
    outside: outside.map((r) => ({
      as_of: r.as_of,
      symbol: r.symbol,
      quantity: r.quantity ?? null,
      cost_basis_inr: r.cost_basis_inr ?? null,
      value_inr: r.value_inr ?? null,
      price_usd: r.price_usd ?? null,
    })),
    money: own && {
      month: opts.month,
      budget: own.budget.months[opts.month] ?? own.budget.default,
      default: own.budget.default,
      months: own.budget.months,
      spent: own.spent,
    },
    mix:
      own &&
      mixOf({
        held,
        outside,
        funds: own.funds,
        usdInr: own.usdInr,
        usClose: new Map(rsus.flatMap((s, i) => (usRows[i]?.[0] ? [[s, usRows[i][0].close]] : []))),
        closeOf: (s) => info.get(s.toUpperCase())?.price ?? null,
        target: own.mix.length
          ? Object.fromEntries(own.mix.map((r) => [r.asset_class, r.share]))
          : null,
      }),
  };
}
