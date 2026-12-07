// The one row a list page draws: a stock with its call, price and day. Built from the API's answer by each screen
// (watchlist/rows.ts). Nothing here is sample data.
import type { CallChange, ListModelView } from "@stockpilot/contract";
import type { Crossing, Levels } from "../../panekit/crossing";
export type Verdict = "sell" | "weak" | "buy" | "keep" | "watch";
export type StockView = {
  id: string;
  name: string;
  symbol: string;
  /** The stock's ISIN as its screen carries it; absent for a watched stock the screen does not hold. */
  isin?: string;
  sector: string;
  exchange: "NSE" | "BSE";
  /** Null when we hold no call for the stock: no chip is drawn. */
  verdict: Verdict | null;
  /** 0..100 for the Strong / Fair / Weak meter: our chance of beating the Nifty. Null when there is no forecast: no meter, "No view yet". */
  strength: number | null;
  /** The newest price we hold, the close before it, and the day it is from; null when we hold none. */
  price: number | null;
  prev: number | null;
  priceOn: string | null;
  /** The IST time of the live quote the price is, when it is one (else it is a close of `priceOn`). Set by `withPricesNow`. */
  priceAt?: string;
  /** The prices at which our view moves up or down a step; absent or null when the call has none. */
  levels?: Levels | null;
  /** The level the live price has reached, or null (the yellow mark). Set by `withPricesNow`. */
  crossing?: Crossing | null;
  /** The share of the price day's volume taken for delivery (percent); null when we hold none. */
  delivery?: number | null;
  /** The last month's closes, oldest first, for the row's small chart; empty when none. */
  spark: number[];
  /** What moved since the call before (R29); the row shows an amber dot and the change in numbers. */
  change?: CallChange | null;
  /** The model's newest read, dated, beside the mechanical call (ticket 459): the row says it, and marks "Two views" when the two disagree. */
  model?: ListModelView | null;
  /** True for a stock whose snooze ended in the last week. */
  back?: boolean;
  /** The stock's place in the momentum ranking (1 is the best); null or absent when it is not ranked. */
  rank?: number | null;
  /** True for a row with no call behind it (Ideas): the row shows its rank and day move, not a verdict chip and a meter. */
  noCall?: boolean;
};
