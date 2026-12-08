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
  problems: z.array(AdminProblem),
  usage: z.array(AdminUsage),
  keys: z.array(AdminKey).default([]),
});
export type AdminOverview = z.infer<typeof AdminOverview>;

/** An ask's GitHub ticket as the Admin board shows it: title, open or closed, its pull request and the checks on it. */
export const AdminTicket = z.object({
  ticket: z.number().int().positive(),
  title: z.string(),
  state: z.enum(["open", "closed"]),
  pr: z
    .object({
      number: z.number().int().positive(),
      url: z.string(),
      state: z.enum(["open", "merged", "closed"]),
      checks: z.enum(["passing", "failing", "pending", "none"]),
    })
    .nullable(),
});
export type AdminTicket = z.infer<typeof AdminTicket>;
export const AdminTickets = z.object({
  tickets: z.array(AdminTicket),
  /** False when GitHub could not be asked (no bot key, or an error): the board shows only the ticket number. */
  available: z.boolean(),
});
export type AdminTickets = z.infer<typeof AdminTickets>;

/** One day's use of a free-tier quota. */
export const LimitMeter = z.object({ used: z.number(), limit: z.number() });
/**
 * Admin's Limits card: today's Cloudflare use against the free daily limits (they reset at 00:00 UTC) and the model
 * calls the Jobs reported today. The meters are null when analytics could not be read (`available: false`).
 */
export const AdminLimits = z.object({
  available: z.boolean(),
  kv_reads: LimitMeter.nullable(),
  kv_writes: LimitMeter.nullable(),
  d1_rows_read: LimitMeter.nullable(),
  d1_rows_written: LimitMeter.nullable(),
  resets_in_minutes: z.number().int().min(0),
  model_calls: z.number().int().min(0),
});
export type AdminLimits = z.infer<typeof AdminLimits>;
