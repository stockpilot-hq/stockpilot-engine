// The every-stock bundle (ADR 0029): the fast content of every stock in one screen a run, so a price-only day rewrites no stock shard and
// the stock pane and the list rows show one price, one call and one chance.
import { z } from "zod";
import { Verdict } from "../calls/calls";
import { IsoDate } from "../core/time";
import { PayloadEnvelope } from "./envelope";
import type { StockEntry, StockShardEntry } from "./screens";

/** The screen's name: one per run, beside the stock shards. */
export const BUNDLE_SCREEN = "bundle";

/** One stock's line: its last close and the one before, the share of the day's volume taken for delivery, the day of that price, and its
 *  call's word and chance with the day it was made (all three null with no call). */
export const BundleStock = z.object({
  close: z.number(),
  prev_close: z.number().nullable(),
  delivery_pct: z.number().nullable(),
  price_on: IsoDate,
  verdict: Verdict.nullable(),
  chance: z.number().min(0).max(1).nullable(),
  call_on: IsoDate.nullable(),
  /** True for a stock too thinly traded to forecast (its word is then "No view yet"). Absent on an older bundle. */
  thin: z.boolean().optional(),
});
export type BundleStock = z.infer<typeof BundleStock>;

export const EveryStockBundle = PayloadEnvelope.omit({
  key: true,
  built_at: true,
  body: true,
}).extend({
  key: z.literal(BUNDLE_SCREEN),
  body: z.object({ version: z.literal(1), stocks: z.record(z.string(), BundleStock) }),
});
export type EveryStockBundle = z.infer<typeof EveryStockBundle>;

/** The stock as the pane shows it: its shard's slow content with the bundle's fast content laid in by stock id. A stock the bundle has no
 *  line for has no head; a line with no call word has no call. */
export function joinStock(
  shard: StockShardEntry | undefined,
  line: BundleStock | null | undefined,
): StockEntry | undefined {
  if (!shard) return undefined;
  const { head, call, ...rest } = shard;
  return {
    ...rest,
    ...(head && line
      ? {
          head: {
            ...head,
            as_of: line.price_on,
            close: line.close,
            prev_close: line.prev_close,
            delivery_pct: line.delivery_pct,
          },
        }
      : {}),
    ...(call && line?.verdict && line.call_on
      ? { call: { ...call, as_of: line.call_on, verdict: line.verdict, chance: line.chance } }
      : {}),
  };
}
