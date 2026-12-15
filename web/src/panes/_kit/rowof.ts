// The list row: every screen's stock rows come from here, so one stock reads the same everywhere. One adapter takes any contract stock shape
// (the shared list's row, a Today call, an idea, a news quote) and returns the row the kit draws, its call word the Shown call's.
import {
  type IdeaCandidate,
  listChange,
  type RuleWord,
  ruleWord,
  type StockListRow,
  shownCall,
  type TodayCall,
  type TodayListed,
} from "@stockpilot/contract";
import type { StockView } from "./types";

/** The last close the news section carries for a stock the shared list does not hold. */
export type NewsQuote = { close: number; prev_close: number | null; as_of: string };

/** The contract stock shapes a list draws. */
export type ListShape =
  /** A row of the shared stock list; `rule` is the portfolio rule's word where one acts on the stock (`ruleCalls`). */
  | { kind: "list"; row: StockListRow; rule?: { rule: RuleWord } }
  /** A call on Today: its action's word where a portfolio rule acts, else the call's own. */
  | { kind: "call"; call: TodayCall | TodayListed }
  /** An Ideas candidate at its `place` among the ideas shown (from 1), priced on the ranking's day `asOf`: it has no call. */
  | { kind: "idea"; idea: IdeaCandidate; place: number; asOf: string | null }
  /** A stock known by name alone (a watched stock the screen holds no row for), with the news section's last close where it has one. */
  | { kind: "quote"; symbol: string; name: string; quote?: NewsQuote | null };

const BARE = {
  sector: "",
  exchange: "NSE",
  verdict: null,
  strength: null,
  price: null,
  prev: null,
  priceOn: null,
  delivery: null,
  change: null,
  rank: null,
} as const;

const strengthOf = (chance: number | null | undefined) =>
  chance == null ? null : Math.round(chance * 100);

/** The row a list draws for a stock, whichever contract shape the screen holds it in. A stock with no view has no word and no strength: no chip. */
export function listRow(shape: ListShape): StockView {
  switch (shape.kind) {
    case "list": {
      const s = shape.row;
      return {
        ...BARE,
        id: s.symbol,
        symbol: s.symbol,
        name: s.name,
        isin: s.isin,
        sector: s.sector ?? "",
        verdict: shownCall({ verdict: s.verdict, rule: shape.rule?.rule }).chip,
        strength: strengthOf(s.chance),
        price: s.price,
        prev: s.prev_close,
        priceOn: s.price_on,
        delivery: s.delivery_pct,
        change: listChange(s),
        model: s.model_view ?? null,
        rank: s.rank,
        levels: { up_at: s.up_at, down_at: s.down_at },
      };
    }
    case "call": {
      const c = shape.call;
      return {
        ...BARE,
        id: c.symbol,
        symbol: c.symbol,
        name: c.name,
        isin: c.isin,
        sector: c.sector ?? "",
        verdict: shownCall({ verdict: c.verdict, rule: ruleWord(c.action) }).chip,
        strength: strengthOf(c.chance),
        price: c.price,
        prev: c.prev_close,
        priceOn: c.price_on,
        delivery: c.delivery_pct,
        change: c.change ?? null,
        model: c.model_view ?? null,
        rank: c.rank,
        levels: { up_at: c.up_at, down_at: c.down_at },
      };
    }
    case "idea": {
      const c = shape.idea;
      return {
        ...BARE,
        id: c.symbol,
        symbol: c.symbol,
        name: c.name,
        isin: c.isin,
        sector: c.sector,
        noCall: true,
        rank: shape.place,
        price: c.close,
        prev: c.prev_close,
        priceOn: shape.asOf,
      };
    }
    case "quote": {
      const q = shape.quote;
      return {
        ...BARE,
        id: shape.symbol,
        symbol: shape.symbol,
        name: shape.name,
        price: q?.close ?? null,
        prev: q?.prev_close ?? null,
        priceOn: q?.as_of ?? null,
      };
    }
  }
}
