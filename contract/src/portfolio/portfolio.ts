import { z } from "zod";
import { RawHolding, RawTrade } from "../kite/kite";

/** A split, bonus, demerger or rights issue, with the terms NSE does not give (`terms` is null until known). */
export const RawAction = z.object({
  symbol: z.string().min(1),
  ex_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kind: z.enum(["split", "bonus", "demerger", "rights"]),
  isin: z.string().nullable(),
  numerator: z.number(),
  denominator: z.number(),
  subject: z.string(),
  source: z.string(),
  terms: z
    .object({
      new_isin: z.string().nullable(),
      new_symbol: z.string().nullable(),
      cost_fraction: z.number().nullable(),
      price: z.number().nullable(),
    })
    .nullable(),
});
export type RawAction = z.infer<typeof RawAction>;

/** `GET /api/portfolio/holdings`: the latest snapshot of each source. The browser does the maths. */
export const HoldingsResponse = z.object({ holdings: z.array(RawHolding) });
export type HoldingsResponse = z.infer<typeof HoldingsResponse>;
/** `GET /api/portfolio/trades`. */
export const TradesResponse = z.object({ trades: z.array(RawTrade) });
export type TradesResponse = z.infer<typeof TradesResponse>;
/** `GET /api/portfolio/corporate-actions`. */
export const ActionsResponse = z.object({ actions: z.array(RawAction) });
export type ActionsResponse = z.infer<typeof ActionsResponse>;

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
/** Owner-only: the monthly buy budget in rupees (a month's own figure, else `default`). */
export const BudgetBody = z.object({
  default: z.number().finite().min(0),
  months: z.record(Month, z.number().finite().min(0)).default({}),
});
export type BudgetBody = z.infer<typeof BudgetBody>;

/** Owner-only: target share of the whole per asset class (`money`'s `LABELS` keys); shares add to 1 within 1%. */
export const MixBody = z
  .object({
    mix: z.partialRecord(
      z.enum(["stocks", "equity_funds", "debt_funds", "gold", "foreign", "other_funds"]),
      z.number().min(0).max(1),
    ),
  })
  .refine((b) => Math.abs(Object.values(b.mix).reduce((a, x) => a + x, 0) - 1) <= 0.01, {
    message: "shares must add to 1",
  });
export type MixBody = z.infer<typeof MixBody>;

/** `GET /api/portfolio/settings` (owner only): both, null until set. */
export const SettingsResponse = z.object({
  budget: BudgetBody.nullable(),
  mix: z.partialRecord(z.string(), z.number()).nullable(),
});
export type SettingsResponse = z.infer<typeof SettingsResponse>;

/** What we own against the target mix, worked out from the stored holdings, prices and the owner's target. Shares are
 * fractions of the priced total. */
export const PlanMix = z.object({
  target_set: z.boolean(),
  total: z.number(),
  rows: z.array(
    z.object({
      class: z.string(),
      label: z.string(),
      value: z.number(),
      share: z.number(),
      target: z.number().nullable(),
    }),
  ),
  /** Holdings with no price yet, left out of the shares. */
  unpriced: z.number().int(),
});
export type PlanMix = z.infer<typeof PlanMix>;

/** One held stock's name, sector and last close, as the Holdings table draws it (no sparkline: Holdings draws none). */
export const HoldingQuote = z.object({
  symbol: z.string().min(1),
  name: z.string().nullable(),
  sector: z.string().nullable(),
  price: z.number().nullable(),
  prev_close: z.number().nullable(),
  price_on: z.string().nullable(),
});
export type HoldingQuote = z.infer<typeof HoldingQuote>;

/** Today's call on a held stock, as the chip the table shows. A stock with no call is absent from `calls`. */
export const HoldingCall = z.object({
  symbol: z.string().min(1),
  chip: z.enum(["sell", "weak", "keep", "buy", "watch"]),
  chance: z.number().nullable(),
});
export type HoldingCall = z.infer<typeof HoldingCall>;

/** A holding outside India, from the owner's statement (rupee figures as the statement gives them; a figure it
 * does not give is null). */
export const OutsideHolding = z.object({
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  symbol: z.string().min(1),
  quantity: z.number().nullable(),
  cost_basis_inr: z.number().nullable(),
  value_inr: z.number().nullable(),
  price_usd: z.number().nullable(),
});
export type OutsideHolding = z.infer<typeof OutsideHolding>;

/** `GET /api/portfolio/overview`: everything the Holdings screen draws, in one read (the rows, the names and prices,
 * today's calls, the holdings outside India, this month's money and the mix). `money` and `mix` are the owner's alone. */
export const OverviewResponse = z.object({
  holdings: z.array(RawHolding),
  quotes: z.array(HoldingQuote),
  calls: z.array(HoldingCall),
  /** The day of the calls that were read; null while none have been published, so a missing call can say why. */
  calls_as_of: z.string().nullable(),
  outside: z.array(OutsideHolding),
  money: z
    .object({
      month: Month,
      /** This month's budget: its own figure, else the default; null until one is set. */
      budget: z.number().nullable(),
      /** The default and each month's own figure, as saved (the edit writes them back). */
      default: z.number().nullable(),
      months: z.record(Month, z.number()),
      spent: z.number(),
    })
    .nullable(),
  /** What we own against the target (the owner's alone, like `money`): null for others. */
  mix: PlanMix.nullable(),
});
export type OverviewResponse = z.infer<typeof OverviewResponse>;
