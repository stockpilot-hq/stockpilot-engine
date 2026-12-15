import { z } from "zod";
import { IstTime } from "../core/time";

/** One count of a click: a screen, and optionally one button on it. Names only, never content. */
export const UsageHit = z.object({
  screen: z.string().min(1).max(40),
  button: z.string().min(1).max(60).optional(),
});
export type UsageHit = z.infer<typeof UsageHit>;
export const UsageStored = z.object({ screen: z.string(), button: z.string(), n: z.number() });

/** One Job of the registry as Admin shows it: the health summary it last posted, and when Try again last asked for it. */
export const AdminJob = z.object({
  job: z.string(),
  group: z.string(),
  /** `none`: the Job has posted no summary yet. */
  status: z.enum(["ok", "red", "skipped", "none"]),
  rows: z.number().nullable(),
  at: z.string().nullable(),
  detail: z.string().nullable(),
  /** When Try again dispatched it, while that is still the latest word on the Job; else null. */
  requested_at: z.string().nullable(),
});
export type AdminJob = z.infer<typeof AdminJob>;
/** The outside sources a Job reads (ADR 0030). The health table holds one row per source per run. */
export const SOURCES = [
  "nse_archives",
  "bse",
  "nse_api",
  "yahoo",
  "news_feeds",
  "amfi",
  "raw_store",
] as const;
export type SourceName = (typeof SOURCES)[number];

/** What a run sends for each source it used: counts of its asks, and what Changed (the adapter's own words) if it did. */
export const SourceRowIn = z.object({
  source: z.enum(SOURCES),
  asked: z.number().int().min(0),
  answered: z.number().int().min(0),
  absent: z.number().int().min(0),
  refused: z.number().int().min(0),
  changed: z.string().max(500).nullable().default(null),
  /** A Job that reads this source ran below its coverage threshold in this run. */
  short: z.boolean().default(false),
  /** The open issue about this source (set by the weekly live check); a later row without one keeps it while the source stays Changed. */
  issue: z.number().int().positive().optional(),
});
export type SourceRowIn = z.infer<typeof SourceRowIn>;
export const SourceRows = z.object({ rows: z.array(SourceRowIn).max(20) });

/** One source as Admin shows it: its colour, when it last answered properly, today's coverage, refusals by day, and what Changed. */
export const AdminSource = z.object({
  source: z.enum(SOURCES),
  /** Plain name, for the row's title. */
  label: z.string(),
  /** `unknown`: no run has reported this source yet. */
  colour: z.enum(["green", "amber", "red", "unknown"]),
  /** One plain sentence on why it has this colour. */
  text: z.string(),
  /** IST time of the last run that got a good answer, or null. */
  last_good: z.string().nullable(),
  /** Today's asks: how many, and the share answered (Absent counts as answered); `share` is null when nothing was asked today. */
  today: z.object({ asked: z.number(), answered: z.number(), share: z.number().nullable() }),
  /** The last 7 IST days, oldest first, with the asks the source refused that day. */
  refusals: z.array(z.object({ day: z.string(), refused: z.number() })),
  /** The last time the source answered in a shape the adapter does not know, and what differed. */
  changed: z.object({ at: z.string(), what: z.string() }).nullable(),
  /** The open issue about it (a red row links to it), or null. */
  issue: z.number().nullable(),
});
export type AdminSource = z.infer<typeof AdminSource>;
export const AdminProblem = z.object({
  id: z.string(),
  at: IstTime,
  message: z.string(),
  pane: z.string().nullable(),
  url: z.string().nullable(),
});
export const AdminNeed = z.object({
  id: z.string(),
  text: z.string(),
  kind: z.string(),
  url: z.string().optional(),
});
export const AdminUsage = z.object({ screen: z.string(), button: z.string(), n: z.number() });

/** One key's expiry: the name and the date only, never the value. */
export const AdminKey = z.object({
  name: z.string(),
  expires_on: z.string().nullable(),
  days_left: z.number().nullable(),
});
export const AdminOverview = z.object({
  at: IstTime,
  needs_you: z.array(AdminNeed),
  jobs: z.array(AdminJob),
  /** One row per outside source, in `SOURCES` order. */
  sources: z.array(AdminSource).default([]),
  problems: z.array(AdminProblem),
  usage: z.array(AdminUsage),
  keys: z.array(AdminKey).default([]),
});
export type AdminOverview = z.infer<typeof AdminOverview>;

/** One day's use of a free-tier quota. */
export const KvKind = z.enum([
  "pointer",
  "today",
  "bundle",
  "flag",
  "request",
  "screen",
  "shard",
  "calls",
  "archive",
]);
export type KvKind = z.infer<typeof KvKind>;
export const LimitMeter = z.object({ used: z.number(), limit: z.number() });
/**
 * Admin's Limits card: today's Cloudflare use against the free daily limits (they reset at 00:00 UTC) and the model
 * calls the Jobs reported today. The meters are null when analytics could not be read (`available: false`).
 */
export const AdminLimits = z.object({
  available: z.boolean(),
  kv_reads: LimitMeter.nullable(),
  /** The write door's count of today's KV writes: always known (a database read), unlike the analytics meters. */
  kv_writes: LimitMeter,
  /** The door's count by key kind, most used first. */
  kv_writes_by_kind: z.array(z.object({ kind: KvKind, used: z.number().int().min(0) })),
  d1_rows_read: LimitMeter.nullable(),
  d1_rows_written: LimitMeter.nullable(),
  resets_in_minutes: z.number().int().min(0),
  model_calls: z.number().int().min(0),
});
export type AdminLimits = z.infer<typeof AdminLimits>;
