// The daily budget ledger check (ADR 0026, #399). Pure: it takes the ledger, the Job registry and the Worker's route paths,
// and returns the problems. `checks/C-399-1.test.ts` feeds it the real files and synthetic ones.

/** The Cloudflare free limits for one day. A planned total may use at most `SHARE` of each. */
export const FREE_LIMITS = {
  d1_reads: 5_000_000,
  d1_writes: 100_000,
  kv_reads: 100_000,
  kv_writes: 1_000,
} as const;
export const SHARE = 0.5;

type Rows = { rows_read?: number; rows_written?: number; kv_reads?: number; kv_writes?: number };
type Daily = Rows & { per_day?: number };
type Route = { ceiling: number; paths: string[]; kv_reads?: number };

export type Ledger = {
  opens_per_day: Record<string, number>;
  screens: Record<string, string[]>;
  routes: Record<string, Route>;
  not_on_a_screen_open: { paths: string[] };
  jobs: Record<string, Rows>;
  overlays: Record<string, Daily>;
  actions: Record<string, Daily>;
  tick: Record<string, Daily>;
};

export type Totals = Record<keyof typeof FREE_LIMITS, number>;

/** A section's entries; `_why` notes are not entries. */
const entries = <T>(o: Record<string, T>) => Object.entries(o).filter(([k]) => !k.startsWith("_"));

/** Planned rows for one day: every screen open's routes, every Job run, every overlay, action and tick. */
export function dailyTotals(l: Ledger): Totals {
  const t: Totals = { d1_reads: 0, d1_writes: 0, kv_reads: 0, kv_writes: 0 };
  for (const [screen, opens] of Object.entries(l.opens_per_day))
    for (const name of l.screens[screen] ?? []) {
      const r = l.routes[name];
      if (!r) continue;
      t.d1_reads += opens * r.ceiling;
      t.kv_reads += opens * (r.kv_reads ?? 0);
    }
  for (const [, j] of entries(l.jobs)) {
    t.d1_reads += j.rows_read ?? 0;
    t.d1_writes += j.rows_written ?? 0;
    t.kv_reads += j.kv_reads ?? 0;
    t.kv_writes += j.kv_writes ?? 0;
  }
  for (const section of [l.overlays, l.actions, l.tick])
    for (const [, d] of entries(section)) {
      const n = d.per_day ?? 1;
      t.d1_reads += n * (d.rows_read ?? 0);
      t.d1_writes += n * (d.rows_written ?? 0);
      t.kv_reads += n * (d.kv_reads ?? 0);
      t.kv_writes += n * (d.kv_writes ?? 0);
    }
  return t;
}

/**
 * Why the ledger fails, in words that name the fix: a total over half a free limit, a registered Job with no row, or a
 * Worker route with no row. `routePaths` are the Worker's person-facing routes.
 */
export function ledgerProblems(
  l: Ledger,
  registeredJobs: string[],
  routePaths: string[],
): string[] {
  const out: string[] = [];
  const t = dailyTotals(l);
  for (const key of Object.keys(FREE_LIMITS) as (keyof Totals)[]) {
    const cap = FREE_LIMITS[key] * SHARE;
    if (t[key] > cap)
      out.push(
        `${key}: planned ${t[key].toLocaleString("en")} a day, over ${SHARE * 100}% of the free limit (${cap.toLocaleString("en")}). Fix a route or Job; never raise the limit`,
      );
  }
  for (const job of registeredJobs)
    if (!(job in l.jobs))
      out.push(
        `Job "${job}" is in config/jobs.json but has no row in config/daily-budget.json jobs`,
      );
  const listed = new Set([
    ...Object.values(l.routes).flatMap((r) => r.paths),
    ...l.not_on_a_screen_open.paths,
  ]);
  for (const p of routePaths)
    if (!listed.has(p)) out.push(`route ${p} has no row in config/daily-budget.json`);
  return out;
}
