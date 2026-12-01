import { z } from "zod";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Name = z.string().regex(/^[A-Z0-9][A-Z0-9&.-]{0,19}$/);

/** One outside-India holding as the broker's Stock Plan page shows it (table `fidelity_holdings`, owner data). */
export const OutsideIndiaHolding = z.object({
  as_of: Day,
  symbol: Name,
  isin: z.string().nullable(),
  quantity: z.number().nullable(),
  cost_basis_inr: z.number().nullable(),
  value_inr: z.number().nullable(),
  price_usd: z.number().nullable(),
});
export type OutsideIndiaHolding = z.infer<typeof OutsideIndiaHolding>;

/** One lot as the statement shows it (table `fidelity_lots`, owner data). */
export const OutsideIndiaLot = z.object({
  as_of: Day,
  symbol: Name,
  isin: z.string().nullable(),
  acquired_on: Day,
  quantity: z.number().nullable(),
  cost_basis_inr: z.number(),
  cost_per_share_inr: z.number().nullable(),
  value_inr: z.number().nullable(),
  gain_inr: z.number().nullable(),
  sale_available: z.string().nullable(),
  grant_date: z.string().nullable(),
  term: z.string().nullable(),
});
export type OutsideIndiaLot = z.infer<typeof OutsideIndiaLot>;

/** The one-time load of outside-India holdings through the signed door (#305). Rows replace by primary key. */
export const OutsideIndiaLoad = z.object({
  holdings: z.array(OutsideIndiaHolding).max(500),
  lots: z.array(OutsideIndiaLot).max(2000),
});
export type OutsideIndiaLoad = z.infer<typeof OutsideIndiaLoad>;

export const OutsideIndiaLoadResponse = z.object({
  ok: z.literal(true),
  holdings: z.number().int(),
  lots: z.number().int(),
  /** Lots that changed the table (a lot already stored with the same values writes nothing). */
  lots_written: z.number().int().min(0),
});
