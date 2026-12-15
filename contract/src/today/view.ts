// The owner's view of a shared screen (ADR 0020): a screen holds public data only, and the owner's data (`OwnerData`) says which of
// its stocks are watched, held or hidden. The two join by ISIN, so a renamed symbol keeps its star, its holding and its hiding; a row
// the owner saved without an ISIN joins by symbol. Today's calls are made here from the screen's list and that data, with the same
// rules (`money` holdcalls); the morning email reads the same screen through `todayView`.
import { type HoldCall, todayCalls as holdCalls } from "../../../money/src/callline/holdcalls";
import { NO_VIEW } from "../calls/calls";
import type { RuleWord } from "../calls/shown";
import type { EventRow } from "../screens/events";
import type { TodayScreen } from "../screens/list-screens";
import type { OwnerData } from "../screens/screens";
import { listChange, type StockListRow } from "../screens/stock-list";
import { type StockRef, stockIndex } from "../stocks/stockref";
import { marketLine } from "./marketline";
import type { TodayCall, TodayListed, TodayResponse } from "./today";

/** The order of the action groups. */
const ACTION_ORDER = ["sell", "trim", "buy"];

export function ownerLens(owner: OwnerData) {
  const watched = stockIndex(
    owner.watch.filter((w) => w.kind === "stock").map((w) => ({ symbol: w.id, isin: w.isin })),
  );
  const held = stockIndex(owner.held);
  const hidden = stockIndex(owner.not_now);
  const never = stockIndex(owner.never_show);
  return {
    isWatched: (s: StockRef) => watched.find(s) !== undefined,
    /** The shares held (summed over accounts), or null when none are held. */
    heldQuantity: (s: StockRef): number | null => held.find(s)?.quantity ?? null,
    isHidden: (s: StockRef) => hidden.find(s) !== undefined,
    /** "Never show": the stock stays off every list and every call. */
    isNever: (s: StockRef) => never.find(s) !== undefined,
  };
}

/** The stocks of the list the owner holds or watches. */
export function picked(list: readonly StockListRow[], owner: OwnerData): StockListRow[] {
  const lens = ownerLens(owner);
  return list.filter(
    (s) => !lens.isNever(s) && (lens.isWatched(s) || lens.heldQuantity(s) !== null),
  );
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
        verdict: s.verdict ?? NO_VIEW,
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
  const rowOf = (
    s: StockListRow,
    action: TodayCall["action"] | TodayListed["action"],
    chance: number | null,
    why: TodayCall["why"],
  ) => ({
    symbol: s.symbol,
    isin: s.isin,
    name: s.name,
    sector: s.sector,
    action,
    verdict: s.verdict ?? null,
    chance,
    held: lens.heldQuantity(s) !== null,
    price: s.price,
    prev_close: s.prev_close,
    price_on: s.price_on,
    delivery_pct: s.delivery_pct,
    rank: s.rank,
    change: listChange(s),
    up_at: s.up_at ?? null,
    down_at: s.down_at ?? null,
    why,
  });
  const call = (c: HoldCall): TodayCall | TodayListed =>
    rowOf(by.get(c.symbol) as StockListRow, c.action, c.chance, c.why as TodayCall["why"]) as
      | TodayCall
      | TodayListed;
  const calls = (made.calls.map(call) as TodayCall[])
    .map((c, i) => ({ c, i }))
    .sort(
      (a, b) => ACTION_ORDER.indexOf(a.c.action) - ACTION_ORDER.indexOf(b.c.action) || a.i - b.i,
    )
    .map(({ c }) => c);
  return {
    calls,
    keeps: made.keeps.map(call) as TodayListed[],
    closest: made.closest.map(call) as TodayListed[],
    line: made.line,
  };
}

const RULE_WORD = { sell: "Sell", trim: "Trim", buy: "Buy" } as const;

/** The portfolio rule's word for a Today action (Sell on a broken stop, Trim for size, Buy), or null for a keep or a closest. */
export function ruleWord(
  action: TodayCall["action"] | TodayListed["action"] | null | undefined,
): RuleWord | null {
  return action === "sell" || action === "trim" || action === "buy" ? RULE_WORD[action] : null;
}

/** The stocks a portfolio rule acts on (Sell, Trim, Buy), by symbol, with the rule's word and why: what the Shown call reads, made once for a whole list. */
export function ruleCalls(list: readonly StockListRow[], owner: OwnerData) {
  return new Map(
    todayCalls(list, owner).calls.map((c) => [
      c.symbol,
      { rule: ruleWord(c.action) as RuleWord, why: c.why },
    ]),
  );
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
