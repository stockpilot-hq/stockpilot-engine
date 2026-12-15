import { z } from "zod";
import { CallChange } from "../calls/calls";
import { EventRow } from "../screens/events";
import { LevelFields, ListModelView } from "../screens/stock-list";

const num = z.number().nullable();

/** Fewer large stocks than this and breadth is left empty rather than guessed. */
export const BREADTH_MIN = 100;
/** Median P/E edges for the value band: under the first is cheap, over the second dear. */
export const VALUE_BAND_EDGES = [18, 24] as const;

/** One row a day of the `market` dataset: the market's health. A figure the sources did not give is null, never zero. */
export const MarketRow = z.object({
  id: z.string().min(1),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nifty_close: num,
  /** The previous trading day's Nifty close; null when the source gave fewer than two closes. Absent on older rows. */
  nifty_prev_close: num.optional(),
  /** The Nifty's distance from its 200-day average, percent. */
  nifty_trend_pct: num,
  nifty_trend: z.enum(["up", "down"]).nullable(),
  /** Share of the largest stocks above their own 200-day average, percent, and how many were counted. */
  breadth_pct: num,
  breadth_n: z.number().int().min(0),
  /** Middle P/E of stocks with a profit, and where it sits: cheap, fair or dear. */
  median_pe: num,
  value_band: z.enum(["cheap", "fair", "dear"]).nullable(),
  /** Plain sentences, English and Kolkata Bengali: JSON text of {key, en, bn}. */
  sentences_json: z.string(),
});
export type MarketRow = z.infer<typeof MarketRow>;

export function marketRowCheck(r: Record<string, unknown>): string | null {
  if (r.nifty_trend_pct === null && r.breadth_pct === null && r.median_pe === null)
    return "no figure at all";
  try {
    const s = JSON.parse(String(r.sentences_json ?? "[]")) as { bn?: string }[];
    if (!s.length) return "no sentence";
    if (s.some((x) => !/[ঀ-৿]/.test(x.bn ?? ""))) return "a sentence has no Bengali";
  } catch {
    return "sentences are not JSON";
  }
  return null;
}

/** One call on Today: a stock with what to do about it and why it is on the list. Sell, Trim and Buy come from the code
 * (`money` holdcalls); a stock with no call is not on Today. Keep and Closest to a buy are not actions (`TodayListed`): they fill
 * the groups under the calls and never change the headline or the email. */
export const TODAY_ACTIONS = ["sell", "trim", "buy"] as const;
export const TodayAction = z.enum(TODAY_ACTIONS);
export type TodayAction = z.infer<typeof TodayAction>;

const said = z.object({ en: z.string().min(1), bn: z.string().min(1) });

export const TodayCall = z.object({
  symbol: z.string().min(1),
  isin: z.string().min(1),
  name: z.string().min(1),
  sector: z.string().nullable(),
  action: TodayAction,
  /** The call's own word (Buy, Hold, Weak, ...); null with none. The row shows the action's word where it is a call, else this one. */
  verdict: z.string().nullable().optional(),
  /** Chance of beating the Nifty, 0..1; null with no view. */
  chance: num,
  /** True when the account holds it. */
  held: z.boolean(),
  price: z.number(),
  prev_close: num,
  price_on: z.string(),
  /** The share of the price day's volume taken for delivery (percent), and the stock's place in the momentum ranking; null with none. */
  delivery_pct: num,
  rank: z.number().int().min(1).nullable(),
  /** What moved since the call before this one (R29); null or absent when nothing moved. */
  change: CallChange.nullable().optional(),
  /** The model's newest read of the stock beside the mechanical call (#459); the row shows its word, its day and the "two views" mark. */
  model_view: ListModelView.nullable().optional(),
  ...LevelFields,
  /** Why the row is there, plain sentences in both languages. */
  why: z.array(said).min(1),
});
export type TodayCall = z.infer<typeof TodayCall>;

/** A row of the groups under the calls: a held stock to keep, or one not held that is closest to a buy. */
export const TodayListed = TodayCall.extend({ action: z.enum(["keep", "closest", "two_views"]) });
export type TodayListed = z.infer<typeof TodayListed>;

export const TodayResponse = z.object({
  /** The headline: what to do, or "Nothing to do today." The morning email says the same. */
  line: z.object({ kind: z.enum(["act", "nothing"]), en: z.string(), bn: z.string() }),
  calls: z.array(TodayCall),
  /** Held stocks with nothing to do about them (action "keep"), weakest chance first. */
  keeps: z.array(TodayListed),
  /** Stocks not held that come closest to a buy (action "closest"), best chance first, at most five. */
  closest: z.array(TodayListed),
  /** Held or watched stocks whose two views disagree (action "two_views"), held first then by symbol, that are not already a call. Never
   * part of the headline. */
  two_views: z.array(TodayListed).default([]),
  /** The day the calls were made (the newest call's day); null with no call Part at all. */
  as_of: z.string().nullable(),
  /** The day of the most recent Kite sync the holdings come from; null when there is none. */
  holdings_as_of: z.string().nullable(),
  /** Filings that touch held or watched stocks, newest first. Absent (empty) when none do. */
  events: z.object({ as_of: z.string().nullable(), rows: z.array(EventRow) }),
  /** One plain line on the market's day, from the indices; null when the indices have no close. */
  market: z.object({ as_of: z.string(), en: z.string(), bn: z.string() }).nullable(),
});
export type TodayResponse = z.infer<typeof TodayResponse>;
