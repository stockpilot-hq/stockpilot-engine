// `insert or replace` that costs nothing when the row is already there with the same values: it inserts the row only
// where no row of the table equals it in every column. A changed row still replaces the old one by its key.
import { D1_MAX_BOUND } from "../../../adapters/src/core/sqlite-d1";

/** The statement text and the values to bind for one row, or a plain `insert or replace` when 2 x columns would pass D1's bind limit. */
export function replaceUnlessSame(
  table: string,
  cols: string[],
  values: unknown[],
): { sql: string; binds: unknown[] } {
  const list = cols.join(",");
  if (cols.length * 2 > D1_MAX_BOUND)
    return {
      sql: `insert or replace into ${table} (${list}) values (${cols.map(() => "?").join(",")})`,
      binds: values,
    };
  const same = cols.map((c) => `${c} is ?`).join(" and ");
  return {
    sql: `insert or replace into ${table} (${list}) select ${cols.map(() => "?").join(",")} where not exists (select 1 from ${table} where ${same})`,
    binds: [...values, ...values],
  };
}
