// The shared stock list that Today and Watchlist read: one row per priced stock, with its latest call.
import { z } from "zod";
import type { CallChange } from "../calls/calls";
import { IsoDate } from "../core/time";
import { CALL_VERDICTS, ModelCall } from "./stock-sections";

/** The model's read as a list row carries it: its word and chance, the day it was read and the "two views" mark. */
export const ListModelView = z.object({
  on: IsoDate,
  call: ModelCall,
  chance_pct: z.number().int().min(0).max(100),
  two_views: z.boolean(),
});
export type ListModelView = z.infer<typeof ListModelView>;

/** The prices at which a call's view moves up or down one step (`StockCall.up_at`, `down_at`), as list rows carry them so the browser can
 *  mark a stock whose live price has crossed one (#450). Null when the call has no such level; absent on an older screen. */
export const LevelFields = {
  up_at: z.number().nullable().optional(),
  down_at: z.number().nullable().optional(),
};

/** One stock on the shared stock list: who it is, its last two closes and the day, the share of the day's volume taken for delivery,
 * the month of closes behind the row's small chart, its momentum rank and its latest call. Public data only; the client picks the
 * held and watched stocks out of it by ISIN. A stock with no call has a null `verdict`. */
export const StockListRow = z.object({
  symbol: z.string().min(1),
  isin: z.string().min(1),
  name: z.string().min(1),
  sector: z.string().nullable(),
  price: z.number(),
  prev_close: z.number().nullable(),
  price_on: IsoDate,
  delivery_pct: z.number().nullable(),
  spark: z.array(z.number()),
  rank: z.number().int().min(1).nullable(),
  verdict: z.enum(CALL_VERDICTS).nullable(),
  chance: z.number().min(0).max(1).nullable(),
  /** The call's stop: where it says to sell at once; null with no view. */
  stop_at: z.number().nullable(),
  ...LevelFields,
  call_on: IsoDate.nullable(),
  /** What moved since the call before this one (R29): the earlier call's day, word and chance. Null or absent when nothing moved. */
  change: z
    .object({
      since: IsoDate,
      from_verdict: z.enum(CALL_VERDICTS),
      from_chance: z.number().nullable(),
    })
    .nullable()
    .optional(),
  /** The model's newest read (#459), null or absent when it has read none. */
  model_view: ListModelView.nullable().optional(),
});
export type StockListRow = z.infer<typeof StockListRow>;

/** The row's change as the list marks it (the word and chance now, and what they were), or null. */
export function listChange(s: StockListRow): CallChange | null {
  if (!s.change || !s.verdict) return null;
  return {
    since: s.change.since,
    from_verdict: s.change.from_verdict,
    verdict: s.verdict,
    from_chance: s.change.from_chance,
    chance: s.chance,
  };
}

/** `today.stocks` and `watchlist.stocks`: every stock the newest price day priced, best known first by symbol. */
export const StockList = z.object({
  as_of: IsoDate.nullable(),
  stocks: z.array(StockListRow),
});
export type StockList = z.infer<typeof StockList>;
