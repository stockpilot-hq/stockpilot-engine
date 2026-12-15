// Health rows (spec #640): one row per run, keyed by kind, name and run. Kind `job` holds a Job's own result; kind `source`
// is for source health. The database holds them, so a health write spends no KV write.
import { type JobHealth, JobHealth as JobHealthSchema } from "@stockpilot/contract";
import type { Ctx } from "../app";

type Where = Pick<Ctx, "d1">;
export type HealthKind = "job" | "source";

/** Rows older than this many days are pruned; the newest 7 days are never pruned. */
export const KEEP_DAYS = 30;
export const MIN_KEEP_DAYS = 7;

/** Record one run of a Job (or source). The run is the report's own time, so a later run never replaces an earlier one. */
export async function writeHealth(
  c: Where,
  name: string,
  h: JobHealth,
  kind: HealthKind = "job",
): Promise<void> {
  const v = JobHealthSchema.parse(h);
  await c.d1
    .prepare(
      `insert into run_health (kind, name, run, status, rows, at, detail) values (?, ?, ?, ?, ?, ?, ?)
       on conflict(kind, name, run) do update set status = excluded.status, rows = excluded.rows, at = excluded.at, detail = excluded.detail`,
    )
    .bind(kind, name, v.at, v.status, v.rows, v.at, v.detail ?? null)
    .run();
}

/** The newest row of a Job (or source), or null when it has none. */
export async function readHealth(
  c: Where,
  name: string,
  kind: HealthKind = "job",
): Promise<JobHealth | null> {
  const row = (await c.d1
    .prepare(
      "select status, rows, at, detail from run_health where kind = ? and name = ? order by run desc limit 1",
    )
    .bind(kind, name)
    .first()) as { status: string; rows: number; at: string; detail: string | null } | null;
  if (!row) return null;
  const p = JobHealthSchema.safeParse({
    status: row.status,
    rows: row.rows,
    at: row.at,
    ...(row.detail ? { detail: row.detail } : {}),
  });
  return p.success ? p.data : null;
}

/** Delete rows older than 30 days. `nowIst` is IST text; the cutoff is never later than 7 days back, so a week is always kept. */
export async function pruneHealth(c: Where, nowIst: string): Promise<void> {
  const day = (daysBack: number) =>
    new Date(Date.parse(`${nowIst.slice(0, 10)}T00:00:00Z`) - daysBack * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const cutoff = Math.min(Date.parse(day(KEEP_DAYS)), Date.parse(day(MIN_KEEP_DAYS)));
  await c.d1
    .prepare("delete from run_health where at < ?")
    .bind(new Date(cutoff).toISOString().slice(0, 10))
    .run();
}
