// Switch-day write estimate: rows the final v2 copy writes into v3 (one row, plus one per index on its table) and
// one normal day, against Cloudflare's 100,000 rows a day for the whole account (preview and production share it).
import {
  D1_DAILY_WRITES,
  datasets,
  migrationDatasets,
  NON_URGENT_WRITE_LIMIT,
} from "../../contract/src";

/** Indexes per table, read from the migrations' `create [unique] index ... on <table>` lines. */
export function indexCounts(migrationSql: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const sql of migrationSql)
    for (const m of sql.matchAll(
      /create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?\w+\s+on\s+(\w+)/gi,
    ))
      out[m[1] as string] = (out[m[1] as string] ?? 0) + 1;
  return out;
}

/** The statements that read v2's table sizes. Reading costs no written rows. */
export const countSql = (tables = Object.values(migrationDatasets).map((d) => d.table)) =>
  tables.map((t) => `select '${t}' as tbl, count(*) as n from ${t}`).join("\nunion all\n");

export type Estimate = {
  tables: { table: string; rows: number; indexes: number; writes: number }[];
  copy: number;
  normalDay: number;
  total: number;
  limit: number;
  guardAt: number;
  verdict: "fits" | "over the guard line" | "over the daily limit";
  advice: string;
};

/** Sum of every dataset's day budget: the most the publishing door lets one normal day write. */
export const normalDayCeiling = () =>
  Object.values(datasets).reduce((n, d) => n + d.writeBudget, 0);

export function estimate(
  v2Rows: Record<string, number>,
  indexes: Record<string, number>,
  normalDay = normalDayCeiling(),
): Estimate {
  const tables = Object.values(migrationDatasets).map((d) => {
    const rows = v2Rows[d.table] ?? 0;
    const idx = indexes[d.table] ?? 0;
    return { table: d.table, rows, indexes: idx, writes: rows * (1 + idx) };
  });
  const copy = tables.reduce((n, t) => n + t.writes, 0);
  const total = copy + normalDay;
  const verdict =
    total > D1_DAILY_WRITES
      ? "over the daily limit"
      : total > NON_URGENT_WRITE_LIMIT
        ? "over the guard line"
        : "fits";
  const room = Math.max(0, NON_URGENT_WRITE_LIMIT - normalDay);
  const days = Math.ceil(copy / Math.max(1, room));
  return {
    tables,
    copy,
    normalDay,
    total,
    limit: D1_DAILY_WRITES,
    guardAt: NON_URGENT_WRITE_LIMIT,
    verdict,
    advice:
      verdict === "fits"
        ? "Copy and one normal day fit under the guard line: run the copy in one go."
        : `Split the copy over ${days} days (at most ${room} copy rows a day) or pause the preview reseed and the history refill that day.`,
  };
}
