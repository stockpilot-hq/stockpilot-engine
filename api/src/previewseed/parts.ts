// The Part layout the data Jobs publish for a per-stock dataset (brief D4): `meta` {n, rows, as_of} plus slices
// `s0000`.. where the slice of a symbol is crc32(symbol) % n. The seed writes it the same way, so the read module is
// tested against the layout it meets in production.
import type { DatabaseSync } from "node:sqlite";

const TABLE = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

export function crc32(text: string): number {
  let c = 0xffffffff;
  for (const b of new TextEncoder().encode(text)) c = (TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const SLICE_ROWS = 500;

export type PartBody = { part: string; body: unknown };

export const sliceName = (i: number) => `s${String(i).padStart(4, "0")}`;

/** `meta` and the slices of a per-stock dataset, about SLICE_ROWS stocks each. */
export function stockParts<T extends { symbol: string }>(rows: T[], asOf: string): PartBody[] {
  const n = Math.max(1, Math.ceil(rows.length / SLICE_ROWS));
  const slices: unknown[][] = Array.from({ length: n }, () => []);
  for (const r of rows) slices[crc32(r.symbol) % n]?.push(r);
  return [
    { part: "meta", body: { n, rows: rows.length, as_of: asOf } },
    ...slices.map((rs, i) => ({ part: sliceName(i), body: { rows: rs } })),
  ];
}

/** A small dataset: the one part `all`. */
export const smallParts = (rows: unknown[]): PartBody[] => [{ part: "all", body: { rows } }];

/** A small dataset whose rows carry one heavy field read for one row at a time (a fund's NAVs or holdings; py/stockpilot/
 * the old Python Parts layout): the list part `all` without the field, and detail slices `d0000`.. of {id, field}, the slice of a
 * row being crc32(id) % n. `perSlice` rows go in a slice. */
export function keyedParts<T extends { id: string }>(
  rows: T[],
  asOf: string,
  field: string,
  perSlice = SLICE_ROWS,
): PartBody[] {
  const n = Math.max(1, Math.ceil(rows.length / perSlice));
  const slices: unknown[][] = Array.from({ length: n }, () => []);
  for (const r of rows)
    slices[crc32(r.id) % n]?.push({ id: r.id, [field]: (r as Record<string, unknown>)[field] });
  const listed = rows.map((r) => {
    const { [field]: _heavy, ...rest } = r as Record<string, unknown>;
    return rest;
  });
  return [
    { part: "meta", body: { n, rows: rows.length, as_of: asOf, parts: ["all"] } },
    { part: "all", body: { rows: listed } },
    ...slices.map((rs, i) => ({ part: `d${String(i).padStart(4, "0")}`, body: { rows: rs } })),
  ];
}

/** Publish a dataset as these parts and a pointer to the run, straight into a local database (tests and seeds). */
export function publishParts(
  raw: DatabaseSync,
  dataset: string,
  runId: string,
  parts: PartBody[],
  opts: { asOf: string; rows: number },
) {
  const put = raw.prepare("insert into parts (dataset, run_id, part, body) values (?,?,?,?)");
  for (const p of parts) put.run(dataset, runId, p.part, JSON.stringify(p.body));
  raw
    .prepare(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,?,null,?,?,?,null,'{}')",
    )
    .run(dataset, runId, opts.asOf, `${opts.asOf}T18:00:00+05:30`, opts.rows);
}

type Sql = {
  prepare(q: string): { bind(...a: unknown[]): { run(): Promise<unknown> } };
};

/** The same, through the app's own database (async), for route tests. A second publish of a dataset moves the pointer
 * on and keeps the run before it as `previous_run_id`, as the publish door does. */
export async function publishPartsTo(
  db: Sql,
  dataset: string,
  runId: string,
  parts: PartBody[],
  opts: { asOf: string; rows: number },
) {
  for (const p of parts)
    await db
      .prepare("insert into parts (dataset, run_id, part, body) values (?,?,?,?)")
      .bind(dataset, runId, p.part, JSON.stringify(p.body))
      .run();
  await db
    .prepare(
      `insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary)
       values (?,?,null,?,?,?,null,'{}')
       on conflict(dataset) do update set previous_run_id = pointers.run_id, run_id = excluded.run_id,
         as_of = excluded.as_of, published_at = excluded.published_at, rows = excluded.rows`,
    )
    .bind(dataset, runId, opts.asOf, `${opts.asOf}T18:00:00+05:30`, opts.rows)
    .run();
}
