// Screen payloads (ADR 0019): what a screen reads, built by the Jobs that feed it and published only when its content
// hash changed. One payload per key; each key is one published dataset `payload_<key>` holding one Part, `body`.
// Per-person data (watchlist, holdings, marks) never enters a payload.
import { z } from "zod";
import { IsoDate } from "../core/time";

/** The payload keys. A later ticket adds its screen's key here and a section schema below. */
export const PAYLOAD_KEYS = ["market"] as const;
export const PayloadKey = z.enum(PAYLOAD_KEYS);
export type PayloadKey = z.infer<typeof PayloadKey>;

/** The dataset a payload is published as (ADR 0011 Parts). */
export const payloadDataset = (key: PayloadKey) => `payload_${key}` as const;
/** The one Part of a payload dataset. */
export const PAYLOAD_PART = "body";

/** One index row of the Indices section; a figure the source did not give is null. */
export const IndexLevel = z.object({
  name: z.string().min(1),
  close: z.number().nullable(),
  change_pct: z.number().nullable(),
  pe: z.number().nullable(),
  pb: z.number().nullable(),
  div_yield: z.number().nullable(),
});
export type IndexLevel = z.infer<typeof IndexLevel>;

/** `market.indices`: the newest day's indices, that day's breadth, and recent days that have prices but no index close. */
export const MarketIndices = z.object({
  as_of: IsoDate.nullable(),
  missing_days: z.array(IsoDate),
  breadth: z.object({
    advances: z.number().int().min(0),
    declines: z.number().int().min(0),
    unchanged: z.number().int().min(0),
  }),
  indices: z.array(IndexLevel),
});
export type MarketIndices = z.infer<typeof MarketIndices>;

export const MarketPayloadBody = z.object({
  version: z.literal(1),
  sections: z.object({ indices: MarketIndices.optional() }),
});
export type MarketPayloadBody = z.infer<typeof MarketPayloadBody>;

export const PayloadEnvelope = z.object({
  key: PayloadKey,
  as_of: IsoDate.nullable(),
  built_at: z.string(),
  /** sha256 of the canonical body: the response's ETag. */
  hash: z.string().min(8),
  body: z.object({ version: z.literal(1), sections: z.object({}).catchall(z.unknown()) }),
});
export type PayloadEnvelope = z.infer<typeof PayloadEnvelope>;

/** What `GET /api/payload/market` answers: the envelope with the market sections typed. */
export const MarketPayload = PayloadEnvelope.extend({
  key: z.literal("market"),
  body: MarketPayloadBody,
});
export type MarketPayload = z.infer<typeof MarketPayload>;
