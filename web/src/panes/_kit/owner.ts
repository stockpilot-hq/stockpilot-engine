// The owner's view of a shared screen (ADR 0020): a screen holds public data only, and the owner's data (`OwnerData`) says which of
// its stocks are watched, held or hidden. The two join by ISIN, so a renamed symbol keeps its star, its holding and its hiding; a row
// the owner saved without an ISIN joins by symbol. Today's calls are made here from the screen's list and that data, with the same
// rules the morning email uses (`money` holdcalls).
import type { EventRow, OwnerData, StockListRow, TodayCall } from "@stockpilot/contract";
import { type HoldCall, todayCalls as holdCalls } from "../../../../money/src/callline/holdcalls";

type Ref = { symbol: string; isin: string | null };

/** Finds the owner's row for a stock: by ISIN when both have one, else by symbol (any case). */
function finder<T extends Ref>(rows: readonly T[]) {
  const byIsin = new Map<string, T>();
  const bySymbol = new Map<string, T>();
  for (const r of rows) {
    if (r.isin) byIsin.set(r.isin, r);
    else bySymbol.set(r.symbol.toUpperCase(), r);
  }
  return (s: Ref): T | undefined =>
    byIsin.get(s.isin ?? "") ?? bySymbol.get(s.symbol.toUpperCase());
}

/** The stock of the list an owner row names: by ISIN when the row has one, else by symbol (any case). */
export function stockOf(list: readonly StockListRow[], ref: Ref): StockListRow | undefined {
  return list.find((s) =>
    ref.isin ? s.isin === ref.isin : s.symbol.toUpperCase() === ref.symbol.toUpperCase(),
  );
}

export function ownerLens(owner: OwnerData) {
  const watched = finder(
    owner.watch.filter((w) => w.kind === "stock").map((w) => ({ symbol: w.id, isin: w.isin })),
  );
  const held = finder(owner.held);
  const hidden = finder(owner.not_now);
  return {
    isWatched: (s: Ref) => watched(s) !== undefined,
    /** The shares held (summed over accounts), or null when none are held. */
    heldQuantity: (s: Ref): number | null => held(s)?.quantity ?? null,
    isHidden: (s: Ref) => hidden(s) !== undefined,
  };
}

/** The stocks of the list the owner holds or watches. */
export function picked(list: readonly StockListRow[], owner: OwnerData): StockListRow[] {
  const lens = ownerLens(owner);
  return list.filter((s) => lens.isWatched(s) || lens.heldQuantity(s) !== null);
}

/** Today's calls for the stocks the owner holds or watches: Sell and Trim for what is held, Buy for what has a Buy call and money left. */
export function todayCalls(list: readonly StockListRow[], owner: OwnerData) {
  const lens = ownerLens(owner);
  const mine = picked(list, owner);
  const made = holdCalls({
    stocks: mine.map((s) => {
      const qty = lens.heldQuantity(s);
      return {
        symbol: s.symbol,
        verdict: s.verdict ?? "No view yet",
        chance: s.chance,
        price: s.price,
        stopAt: s.stop_at,
        held: qty === null ? null : { quantity: qty },
      };
    }),
    moneyLeft: owner.money_left,
    notNow: new Set(mine.filter(lens.isHidden).map((s) => s.symbol)),
  });
  const by = new Map(mine.map((s) => [s.symbol, s]));
  const calls = made.calls.map((c: HoldCall): TodayCall => {
    const s = by.get(c.symbol) as StockListRow;
    return {
      symbol: s.symbol,
      name: s.name,
      action: c.action,
      chance: c.chance,
      held: lens.heldQuantity(s) !== null,
      price: s.price,
      prev_close: s.prev_close,
      price_on: s.price_on,
      why: c.why as TodayCall["why"],
    };
  });
  return { calls, line: made.line };
}

/** The filings that touch a held or watched stock, in the order the screen gives them (newest first). */
export function ourEvents(
  events: readonly EventRow[],
  list: readonly StockListRow[],
  owner: OwnerData,
): EventRow[] {
  const isins = new Set(picked(list, owner).map((s) => s.isin));
  return events.filter((e) => isins.has(e.isin));
}
