// The Holdings screen's one read (spec 293, #308, #432): the owner's own rows and tables, joined with each held stock's name,
// price and call from its shard screen (ADR 0020: public data is read from screens, never composed here). A figure with no
// source is null, never zero: the screen says why it is blank.
import {
  BUSY_MOVE_PCT,
  type HoldingCall,
  type HoldingQuote,
  type OverviewResponse,
  pickCall,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { readStockEntries } from "../screenstore/reader";
import { mixOf } from "./mix";
import { all, budgetRows, latestHoldings, outsideHoldings, spentIn } from "./store";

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
  const [budget, spent, mix, fx] = await Promise.all([
    budgetRows(ctx),
    spentIn(ctx, month),
    all(ctx, "select asset_class, share from money_mix"),
    all(ctx, "select usd_inr from fx_rates order by day desc limit 1"),
  ]);
  return { budget, spent, mix, usdInr: (fx[0]?.usd_inr as number | undefined) ?? null };
}

export async function readOverview(
  ctx: Ctx,
  opts: { month: string; owner: boolean },
): Promise<OverviewResponse> {
  const [held, outside, own] = await Promise.all([
    latestHoldings(ctx),
    outsideHoldings(ctx),
    opts.owner ? ownerTables(ctx, opts.month) : Promise.resolve(null),
  ]);
  const symbols = [...new Set(held.filter((h) => h.kind === "stock").map((h) => String(h.symbol)))];
  const rsus = [...new Set(held.filter((h) => h.kind === "rsu").map((h) => String(h.symbol)))];
  const [entries, usRows] = await Promise.all([
    readStockEntries(ctx, symbols),
    own
      ? Promise.all(
          rsus.map((s) =>
            all(ctx, "select close from us_prices where symbol = ? order by date desc limit 1", s),
          ),
        )
      : Promise.resolve([]),
  ]);

  const quotes: HoldingQuote[] = symbols.map((symbol) => {
    const head = entries.get(symbol)?.head;
    return {
      symbol,
      name: head?.name ?? null,
      sector: null, // a stock's sector arrives with its facts (#442)
      price: head?.close ?? null,
      prev_close: head?.prev_close ?? null,
      price_on: head?.as_of ?? null,
    };
  });
  const calls: HoldingCall[] = [];
  let callsAsOf: string | null = null;
  for (const symbol of symbols) {
    const c = pickCall(entries.get(symbol)?.calls ?? []);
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
        usdInr: own.usdInr,
        usClose: new Map(rsus.flatMap((s, i) => (usRows[i]?.[0] ? [[s, usRows[i][0].close]] : []))),
        closeOf: (s) => entries.get(s.toUpperCase())?.head?.close ?? null,
        target: own.mix.length
          ? Object.fromEntries(own.mix.map((r) => [r.asset_class, r.share]))
          : null,
      }),
  };
}
