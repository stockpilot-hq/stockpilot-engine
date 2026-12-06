import { z } from "zod";
import { RawTrade } from "../kite/kite";
import { IsoDate } from "./time";

/** What the ingest door writes, by kept table: the owner's documents' trades. A row is checked against its table's schema
 * before it is stored (Python checks the same generated schema first, `ingest.<table>`). The door writes nothing else. */
export const INGEST_TABLES = { document_trades: RawTrade } as const;
export type IngestTable = keyof typeof INGEST_TABLES;

/** Ingest door: write-only, one batch of rows for one kept table, tagged with the run's id. */
export const IngestRequest = z.object({
  table: z.enum(Object.keys(INGEST_TABLES) as [IngestTable, ...IngestTable[]]),
  run_id: z.string().min(1),
  rows: z.array(z.record(z.string(), z.unknown())).max(5000),
});
export const IngestResponse = z.object({
  accepted: z.number().int().min(0),
  held_back: z.number().int().min(0),
  /** Rows that changed the table; a row already stored with the same values is accepted and writes nothing. */
  written: z.number().int().min(0).optional(),
});

/** What Python reads to decide whether today is worth running. */
export const MarketStatus = z.object({
  date: IsoDate,
  is_trading_day: z.boolean(),
  reason: z.string().nullable(),
});
