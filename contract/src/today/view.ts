// The owner's view of a shared screen (ADR 0020): a screen holds public data only, and the owner's data (`OwnerData`) says which of
// its stocks are watched, held or hidden. The two join by ISIN, so a renamed symbol keeps its star, its holding and its hiding; a row
// the owner saved without an ISIN joins by symbol. Today's calls are made here from the screen's list and that data, with the same
// rules (`money` holdcalls); the morning email reads the same screen through `todayView`.
import { type HoldCall, todayCalls as holdCalls } from "../../../money/src/callline/holdcalls";
import { type EventRow, listChange, type StockListRow, type TodayScreen } from "../payload/payload";
import type { OwnerData } from "../screens/screens";
import { type StockRef, stockIndex } from "../stocks/stockref";
import { marketLine } from "./marketline";
import type { TodayCall, TodayListed, TodayResponse } from "./today";

export function ownerLens(owner: OwnerData) {
  const watched = stockIndex(
    owner.watch.filter((w) => w.kind === "stock").map((w) => ({ symbol: w.id, isin: w.isin })),
  );
  const held = stockIndex(owner.held);
  const hidden = stockIndex(owner.not_now);
  return {
    isWatched: (s: StockRef) => watched.find(s) !== undefined,
    /** The shares held (summed over accounts), or null when none are held. */
    heldQuantity: (s: StockRef): number | null => held.find(s)?.quantity ?? null,
    isHidden: (s: StockRef) => hidden.find(s) !== undefined,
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
  const call = (c: HoldCall): TodayCall | TodayListed => {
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
      change: listChange(s),
      why: c.why as TodayCall["why"],
    };
  };
  return {
    calls: made.calls.map(call) as TodayCall[],
    keeps: made.keeps.map(call) as TodayListed[],
    closest: made.closest.map(call) as TodayListed[],
    line: made.line,
  };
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

const NO_STOCKS: StockListRow[] = [];

/** What Today says for one owner: the screen (every stock, the filings, the indices) joined to the owner's data. The Today pane and the
 * morning email both show this, so the email says what Today says. With no screen published yet it says there is nothing to do. */
export function todayView(screen: TodayScreen | null, owner: OwnerData): TodayResponse {
  const sections = screen?.body.sections ?? {};
  const list = sections.stocks?.stocks ?? NO_STOCKS;
  const { calls, keeps, closest, line } = todayCalls(list, owner);
  const days = list
    .filter((s) => calls.some((c) => c.symbol === s.symbol))
    .map((s) => s.call_on ?? "");
  return {
    line,
    calls,
    keeps,
    closest,
    as_of: days.reduce<string | null>((a, d) => (d && (!a || d > a) ? d : a), null),
    holdings_as_of: owner.held_as_of,
    events: {
      as_of: sections.events?.as_of ?? null,
      rows: ourEvents(sections.events?.events ?? [], list, owner),
    },
    market: marketLine(sections.indices),
  };
}
