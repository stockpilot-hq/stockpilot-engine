import { z } from "zod";
import { IstTime } from "../core/time";

/** One count of a click: a screen, and optionally one button on it. Names only, never content. */
export const UsageHit = z.object({
  screen: z.string().min(1).max(40),
  button: z.string().min(1).max(60).optional(),
});
export type UsageHit = z.infer<typeof UsageHit>;
export const UsageStored = z.object({ screen: z.string(), button: z.string(), n: z.number() });

export const AdminFreshness = z.object({
  dataset: z.string(),
  job: z.string(),
  schedule: z.string(),
  updated_at: IstTime.nullable(),
  window_hours: z.number(),
  state: z.enum(["fresh", "stale", "never"]),
});
export const AdminRun = z.object({
  key: z.string(),
  kind: z.string(),
  day: z.string(),
  status: z.enum(["queued", "running", "done", "failed"]),
  attempts: z.number(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  error: z.string().nullable(),
  /** Median seconds of the kind's last finished runs: the time a running Job is expected to take. */
  expected_seconds: z.number().nullable().default(null),
  trail: z.array(z.object({ at: z.string().nullable(), text: z.string() })),
});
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

export const AdminWrites = z.object({
  day: z.string(),
  used: z.number(),
  limit: z.number(),
  guard_at: z.number(),
  state: z.enum(["ok", "guarding", "full"]),
});

/** One key's expiry: the name and the date only, never the value. */
export const AdminKey = z.object({
  name: z.string(),
  expires_on: z.string().nullable(),
  days_left: z.number().nullable(),
});
/** When a Job kind starts next on its own; `at` is null for a kind that only runs on a press. */
export const AdminNextRun = z.object({
  kind: z.string(),
  at: IstTime.nullable(),
  due: z.boolean(),
});

/** The last nightly backup and weekly restore proof: when, and whether it passed. Null before the first. */
export const AdminBackup = z.object({ at: IstTime, ok: z.boolean() });

export const AdminOverview = z.object({
  at: IstTime,
  needs_you: z.array(AdminNeed),
  freshness: z.array(AdminFreshness),
  runs: z.array(AdminRun),
  problems: z.array(AdminProblem),
  usage: z.array(AdminUsage),
  writes: AdminWrites.optional(),
  keys: z.array(AdminKey).default([]),
  next_runs: z.array(AdminNextRun).default([]),
  backup: z.object({ backup: AdminBackup.nullable(), drill: AdminBackup.nullable() }).optional(),
});
export type AdminOverview = z.infer<typeof AdminOverview>;

export const AdminRetry = z.object({ key: z.string().min(1).max(200) });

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
