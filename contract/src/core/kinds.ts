import { z } from "zod";

/**
 * The five kinds of data (ADR 0011). A dataset names its kind before it is built; the kind decides where it lives, how
 * it changes shape and what happens to it when a Job reruns.
 * - `owner_data`: what a person entered or the owner's documents gave (watchlist, marks, holdings, trades, settings).
 *   Kept; plain one-step migrations only.
 * - `record`: what was said on a day (calls, their scores, model analyses, postmortems, nightly notes, news judgements,
 *   archived days, long-term marks, past orders). Kept; plain one-step migrations only.
 * - `price_history`: `stock_history`, kept as it is.
 * - `published_data`: what a Job computes, published as Parts (a few JSON rows, each under 200 KB). Rebuilt by rerunning
 *   the Job, never migrated. News is published data and keeps 90 days inside its Part.
 * - `controls`: flags and Job health; live in KV, so a database outage cannot hide them.
 */
export const DataKind = z.enum([
  "owner_data",
  "record",
  "price_history",
  "published_data",
  "controls",
]);
export type DataKind = z.infer<typeof DataKind>;

/** Where each kind lives. */
export const KIND_HOME: Readonly<Record<DataKind, string>> = {
  owner_data: "D1 small rows, indexed; plain migrations",
  record: "D1 small rows, indexed; plain migrations",
  price_history: "D1 stock_history",
  published_data: "D1 parts, keyed (dataset, run, part)",
  controls: "KV",
};

/** The owner data tables: never dropped, renamed or emptied (api/migrate/data-rule.test.ts fails if a migration does). */
export const OWNER_TABLES = [
  "watchlist",
  "not_now",
  "mark_seen",
  "holdings",
  "trades",
  "trade_tags",
  "kite_syncs",
  "document_trades",
  "corporate_actions",
  "action_terms",
  "fidelity_holdings",
  "fidelity_lots",
  "feedback",
  "money_budgets",
  "money_mix",
  "layout",
] as const;

/** The record tables: never dropped, renamed or emptied, like the owner tables. */
export const RECORD_TABLES = [
  "calls",
  "call_scores",
  "analyse_calls",
  "fund_analyse_calls",
  "postmortems",
  "nightly_notes",
  "news_impact",
  "news_judged",
  "bench_reports",
  "archived_days",
  "long_term_marks",
  "smallcase_orders",
] as const;

/** The kind of every registered dataset (contract/src/datasets.ts). A new dataset is added here first. */
export const datasetKinds = {
  ping: "controls",
  documents: "owner_data",
  calendar: "published_data",
  funds: "published_data",
  fund_calls: "published_data",
  fund_holdings: "published_data",
  facts: "published_data",
  screen: "published_data",
  calls_runs: "published_data",
  lists: "published_data",
  record_runs: "published_data",
  market: "published_data",
  dividends: "published_data",
  usprices: "published_data",
  news_items: "published_data",
  history: "published_data",
  mechanical: "published_data",
  universe: "published_data",
  stocklist: "published_data",
  feedback: "owner_data",
} as const satisfies Record<string, DataKind>;

export const kindOf = (dataset: string): DataKind | undefined =>
  Object.hasOwn(datasetKinds, dataset)
    ? (datasetKinds as Record<string, DataKind>)[dataset]
    : undefined;

/** One part of a shared daily dataset: at most this many bytes of JSON (the Worker has 10 ms of CPU per request). */
export const PART_MAX_BYTES = 200_000;
/** Part names: short, lowercase; `all` for a dataset that is one part, `s0042` style for a slice of stocks. */
export const PartName = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/);

/** A batch of parts for one run of one published dataset, through the ingest door (brief D4, D13). */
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
