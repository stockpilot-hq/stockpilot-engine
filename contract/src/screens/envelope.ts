// The envelope every published screen shares: its key, day, build time and content hash.
import { z } from "zod";
import { IsoDate } from "../core/time";

/** The payload keys. A later ticket adds its screen's key here and a section schema below. */
export const PAYLOAD_KEYS = [
  "market",
  "events",
  "ideas",
  "today",
  "watchlist",
  "search",
  "record",
] as const;
const PayloadKey = z.enum(PAYLOAD_KEYS);

export const PayloadEnvelope = z.object({
  key: PayloadKey,
  as_of: IsoDate.nullable(),
  built_at: z.string(),
  /** sha256 of the canonical body: the response's ETag. */
  hash: z.string().min(8),
  body: z.object({ version: z.literal(1), sections: z.object({}).catchall(z.unknown()) }),
});
export type PayloadEnvelope = z.infer<typeof PayloadEnvelope>;
