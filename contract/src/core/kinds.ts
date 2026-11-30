import { z } from "zod";

/**
 * The four kinds of data (brief D3, ADR 0010). A dataset names its kind before it is built; the kind decides where
 * it lives and how a screen reads it.
 * - `shared_daily`: the same for everyone, rebuilt each night; published as parts (a few JSON rows, each under 200 KB).
 * - `near_live`: news; small rows kept 90 days, read by key and time.
 * - `per_person`: holdings, watchlist, marks, feedback, settings, call history; small indexed rows, read by key.
 * - `controls`: release pause, flags, health; live in KV, so a database outage cannot hide them.
 */
export const DataKind = z.enum(["shared_daily", "near_live", "per_person", "controls"]);
export type DataKind = z.infer<typeof DataKind>;

/** Where each kind lives. */
export const KIND_HOME: Readonly<Record<DataKind, string>> = {
  shared_daily: "D1 parts, keyed (dataset, run, part)",
  near_live: "D1 small rows, 90 days",
  per_person: "D1 small rows, indexed",
  controls: "KV",
};

/** The kind of every registered dataset (contract/src/datasets.ts). A new dataset is added here first. */
export const datasetKinds = {
  ping: "controls",
  documents: "per_person",
  calendar: "shared_daily",
  funds: "shared_daily",
  fund_calls: "shared_daily",
  fund_holdings: "shared_daily",
  facts: "shared_daily",
  screen: "shared_daily",
  calls_runs: "shared_daily",
  lists: "shared_daily",
  record_runs: "per_person",
  market: "shared_daily",
  dividends: "shared_daily",
  usprices: "shared_daily",
  news_items: "near_live",
  history: "shared_daily",
  mechanical: "shared_daily",
  universe: "shared_daily",
  stocklist: "shared_daily",
  feedback: "per_person",
} as const satisfies Record<string, DataKind>;

export const kindOf = (dataset: string): DataKind | undefined =>
  Object.hasOwn(datasetKinds, dataset)
    ? (datasetKinds as Record<string, DataKind>)[dataset]
    : undefined;

/** One part of a shared daily dataset: at most this many bytes of JSON (the Worker has 10 ms of CPU per request). */
export const PART_MAX_BYTES = 200_000;
/** Part names: short, lowercase; `all` for a dataset that is one part, `s0042` style for a slice of stocks. */
export const PartName = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/);

/** A batch of parts for one run of one shared daily dataset, through the ingest door (brief D4, D13). */
export const PartsRequest = z.object({
  dataset: z.string().min(1),
  run_id: z.string().min(1),
  /** Rows this batch will write, declared up front: the door refuses a batch that takes the day past its share. */
  expected_rows: z.number().int().min(1).max(500),
  parts: z
    .array(z.object({ part: PartName, body: z.unknown() }))
    .min(1)
    .max(100),
});
export type PartsRequest = z.infer<typeof PartsRequest>;
export const PartsResponse = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    written: z.number().int().min(0),
    unchanged: z.number().int().min(0),
  }),
  z.object({ status: z.literal("skipped"), reason: z.literal("budget") }),
]);
export type PartsResponse = z.infer<typeof PartsResponse>;
/** The door refuses a write that would take the day past this share of D1's daily write limit (spec 194 D13). */
export const PARTS_WRITE_SHARE = 0.6;

/** Workers KV allows this many puts a day (free plan, whole account). */
export const KV_DAILY_PUTS = 1000;
/** Part copies in KV (#256) may use this share of the day's puts, together with the Job health puts. */
export const PARTS_KV_SHARE = 0.3;

/** KV keys of the controls store (brief D9). Flags are `flag:<key>`; health is `health:<part>`; the copy of a Part is
 * `part:<dataset>/<part>`; `kvputs:<UTC day>` counts the day's puts (Parts and health) against the share above. */
export const CONTROL_KEYS = {
  releasePause: "pause_releases",
  /** The last changes of the pause: who, when, why. Newest first. */
  pauseLog: "pause_log",
  /** A pause-door nonce already used (expires after the replay window). */
  pauseNoncePrefix: "pause_nonce:",
  flagPrefix: "flag:",
  healthPrefix: "health:",
  rollbackPrefix: "rollback:",
  partPrefix: "part:",
  putCountPrefix: "kvputs:",
} as const;
export const JobHealth = z.object({
  status: z.enum(["ok", "red", "skipped"]),
  rows: z.number().int().min(0),
  at: z.string(),
  detail: z.string().optional(),
});
export type JobHealth = z.infer<typeof JobHealth>;
