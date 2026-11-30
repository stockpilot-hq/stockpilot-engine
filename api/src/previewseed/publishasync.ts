// Test helper: a dataset published as Parts only, straight into an app's database (the same layout the Jobs write).
import type { SqliteD1 } from "../../../adapters/src/core";
import type { PartBody } from "./parts";

export async function publishPartsTo(
  db: SqliteD1,
  dataset: string,
  parts: PartBody[],
  opts: { asOf: string; rows: number; run?: string },
) {
  const run = opts.run ?? `${dataset}-1`;
  for (const p of parts)
    await db
      .prepare("insert into parts (dataset, run_id, part, body) values (?,?,?,?)")
      .bind(dataset, run, p.part, JSON.stringify(p.body))
      .run();
  await db
    .prepare(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,?,null,?,?,?,null,'{}')",
    )
    .bind(dataset, run, opts.asOf, `${opts.asOf}T18:00:00+05:30`, opts.rows)
    .run();
}
