// The owner's view of a shared screen (ADR 0020): a screen holds public data only, and the owner's data (`OwnerData`) says which of
// its stocks are watched, held or hidden. The two join by ISIN, so a renamed symbol keeps its star, its holding and its hiding; a row
// the owner saved without an ISIN joins by symbol. Today's calls are made here from the screen's list and that data, with the same
// rules (`money` holdcalls); the morning email reads the same screen through `todayView`.
import { type HoldCall, todayCalls as holdCalls } from "../../../money/src/callline/holdcalls";
import type { EventRow } from "../screens/events";
import type { TodayScreen } from "../screens/list-screens";
import type { OwnerData } from "../screens/screens";
import { listChange, type StockListRow } from "../screens/stock-list";
import type { ModelCall } from "../screens/stock-sections";
import { type StockRef, stockIndex } from "../stocks/stockref";
import { marketLine } from "./marketline";
import type { TodayCall, TodayListed, TodayResponse } from "./today";

const MODEL_WORDS: Record<ModelCall, { en: string; bn: string }> = {
  buy: { en: "buy", bn: "কিনুন" },
  watch: { en: "wait and watch", bn: "অপেক্ষা করুন" },
  avoid: { en: "avoid", bn: "এড়িয়ে চলুন" },
};
const VERDICT_BN: Record<string, string> = {
  Buy: "কিনুন",
  Watch: "নজরে রাখুন",
  Hold: "ধরে রাখুন",
  Weak: "দুর্বল",
  Sell: "বিক্রি করুন",
};

/** Why a stock is raised for its two views: the model's word and the numbers' word, side by side. */
function twoViewsWhy(s: StockListRow) {
  const m = s.model_view;
  if (!m) return [];
  const word = MODEL_WORDS[m.call];
  const verdict = s.verdict ?? "No view yet";
  return [
    {
      en: `Our model says ${word.en} (${m.chance_pct} in 100); our numbers say ${verdict}.`,
      bn: `আমাদের মডেল বলছে ${word.bn} (১০০-তে ${m.chance_pct}); আমাদের হিসাব বলছে ${VERDICT_BN[verdict] ?? verdict}।`,
    },
  ];
}

/** The order of the action groups; inside a group a stock with two views comes first, then the code's own order. */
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

/** Today's calls for the stocks the owner holds or watches: Sell and Trim for what is held, Buy for what has a Buy call and money left.
 * A stock whose two views disagree is marked and raised above the other calls of its group; one that is no call (a Keep, a Closest to a
 * buy, or none at all) is lifted into the `two_views` group, so it is not lost in a folded group or left off Today. */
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
  const rowOf = (
    s: StockListRow,
    action: TodayCall["action"] | TodayListed["action"],
    chance: number | null,
    why: TodayCall["why"],
  ) => ({
    symbol: s.symbol,
    name: s.name,
    action,
    verdict: s.verdict ?? null,
    chance,
    held: lens.heldQuantity(s) !== null,
    price: s.price,
    prev_close: s.prev_close,
    price_on: s.price_on,
    change: listChange(s),
    model_view: s.model_view ?? null,
    up_at: s.up_at ?? null,
    down_at: s.down_at ?? null,
    why,
  });
  const call = (c: HoldCall): TodayCall | TodayListed =>
    rowOf(by.get(c.symbol) as StockListRow, c.action, c.chance, c.why as TodayCall["why"]) as
      | TodayCall
      | TodayListed;
  const marked = (symbol: string) => by.get(symbol)?.model_view?.two_views === true;
  const calls = (made.calls.map(call) as TodayCall[])
    .map((c, i) => ({ c, i }))
    .sort(
      (a, b) =>
        ACTION_ORDER.indexOf(a.c.action) - ACTION_ORDER.indexOf(b.c.action) ||
        Number(marked(b.c.symbol)) - Number(marked(a.c.symbol)) ||
        a.i - b.i,
    )
    .map(({ c }) => c);
  const isCall = new Set(calls.map((c) => c.symbol));
  const hiddenNow = new Set(mine.filter(lens.isHidden).map((s) => s.symbol));
  const twoViews = mine
    .filter((s) => marked(s.symbol) && !isCall.has(s.symbol) && !hiddenNow.has(s.symbol))
    .map((s) => rowOf(s, "two_views", s.chance, twoViewsWhy(s)) as TodayListed)
    .sort((a, b) => Number(b.held) - Number(a.held) || a.symbol.localeCompare(b.symbol));
  const lifted = new Set(twoViews.map((c) => c.symbol));
  return {
    calls,
    keeps: (made.keeps.map(call) as TodayListed[]).filter((c) => !lifted.has(c.symbol)),
    closest: (made.closest.map(call) as TodayListed[]).filter((c) => !lifted.has(c.symbol)),
    two_views: twoViews,
    line: made.line,
  };
}

const ACTION_WORD = { sell: "Sell", trim: "Trim", buy: "Buy" } as const;

/** The one call word of a stock, wherever it appears (a Today row, a list row, its pane, "What changed"): the portfolio rule's word when a rule
 * acts on it (`action` is sell, trim or buy: Sell on a broken stop, Trim for size, Buy), else the call's own word (null with no call). */
export function callWord(
  action: TodayCall["action"] | TodayListed["action"] | null | undefined,
  verdict: string | null | undefined,
): string | null {
  if (action === "sell" || action === "trim" || action === "buy") return ACTION_WORD[action];
  return verdict && verdict !== "No view yet" ? verdict : null;
}

/** `callWord` for one symbol of a list, with the rule's why: what the stock's pane shows. */
export function shownCall(
  list: readonly StockListRow[],
  owner: OwnerData,
  symbol: string,
): { word: string | null; why: TodayCall["why"] | null } {
  const acted = ruleCalls(list, owner).get(symbol);
  if (acted) return acted;
  return { word: callWord(null, list.find((s) => s.symbol === symbol)?.verdict), why: null };
}

/** The stocks a portfolio rule acts on (Sell, Trim, Buy), by symbol, with the rule's word and why: what `shownCall` reads, made once for a whole list. */
export function ruleCalls(list: readonly StockListRow[], owner: OwnerData) {
  return new Map(
    todayCalls(list, owner).calls.map((c) => [
      c.symbol,
      { word: callWord(c.action, null) as string, why: c.why },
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
  const { calls, keeps, closest, two_views, line } = todayCalls(list, owner);
  const days = list
    .filter((s) => calls.some((c) => c.symbol === s.symbol))
    .map((s) => s.call_on ?? "");
  return {
    line,
    calls,
    keeps,
    closest,
    two_views,
    as_of: days.reduce<string | null>((a, d) => (d && (!a || d > a) ? d : a), null),
    holdings_as_of: owner.held_as_of,
    events: {
      as_of: sections.events?.as_of ?? null,
      rows: ourEvents(sections.events?.events ?? [], list, owner),
    },
    market: marketLine(sections.indices),
  };
}
