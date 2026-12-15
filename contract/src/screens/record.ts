// What the record screen reads: how the calls scored (GLOSSARY: Track record), built by the Live scorer Job from real scores.
import { z } from "zod";
import { IsoDate } from "../core/time";
import { PayloadEnvelope } from "./envelope";

/** Scored calls before a result is called a lean, and before it is called a result (the scorer's `standing` of a window turns on them). */
export const RECORD_TOO_EARLY = 30;
export const RECORD_LEAN_UNTIL = 100;

/** One reliability bin: of the calls told a chance in [`from`, `to`) (a fraction), `said` is their mean told chance, `happened` the share that beat the TRI. */
const ReliabilityBin = z.object({
  from: z.number().min(0).max(1),
  to: z.number().min(0).max(1),
  said: z.number(),
  happened: z.number(),
  n: z.number().int().min(1),
});

/** The scores of one window (63 trading days is 3 months, 21 is 1 month): `hit_share` is the share of calls whose stock beat the Nifty 50 TRI,
 * `mean_excess` their mean return over the TRI (fractions), `brier` the mean Brier score of the told chance and `base_brier` of the base rate alone
 * (null for a window the chance was not told for). The reliability table is for the window the chance was told for. */
export const RecordWindow = z.object({
  window_days: z.number().int(),
  months: z.number().int(),
  n: z.number().int().min(0),
  standing: z.enum(["too_early", "lean", "result"]),
  hit_share: z.number().nullable(),
  mean_excess: z.number().nullable(),
  brier: z.number().nullable(),
  base_brier: z.number().nullable(),
  reliability: z.array(ReliabilityBin),
});
export type RecordWindow = z.infer<typeof RecordWindow>;

/** One scored call: its stock, the day it was made, the day its window ended, the word and chance told, and how it came out. */
export const RecordScore = z.object({
  symbol: z.string().min(1),
  call_on: IsoDate,
  scored_on: IsoDate,
  window_days: z.number().int(),
  verdict: z.string(),
  chance: z.number().nullable(),
  hit: z.boolean(),
  excess: z.number(),
});
export type RecordScore = z.infer<typeof RecordScore>;

/** `record.scores`: a window each for 3 months and 1 month, and the newest scored calls. `as_of` is the newest price day the scorer read. */
export const RecordScores = z.object({
  as_of: IsoDate.nullable(),
  windows: z.array(RecordWindow),
  recent: z.array(RecordScore).max(30),
});
export type RecordScores = z.infer<typeof RecordScores>;

/** What the `record` screen holds: the envelope with the scores typed. */
export const RecordPayload = PayloadEnvelope.extend({
  key: z.literal("record"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({ scores: RecordScores.optional() }),
  }),
});
export type RecordPayload = z.infer<typeof RecordPayload>;
