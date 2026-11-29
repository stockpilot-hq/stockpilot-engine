// The parts store (brief D3, D4, D13): shared daily data as a few JSON rows keyed (dataset, run, part), each under
// 200 KB. `writeParts` is the one writer (the ingest door calls it); `readPart` is the one reader: one row by key, kept
// in this isolate's memory by run, so a repeat read costs no database row at all.
import {
  D1_DAILY_WRITES,
  kindOf,
  PART_MAX_BYTES,
  PARTS_WRITE_SHARE,
  type PartsRequest,
  type PartsResponse,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { currentPointer } from "./lib";

type Memory = { parts: Map<string, unknown> };
const memories = new WeakMap<object, Memory>();
const memoryOf = (ctx: Ctx): Memory => {
  let m = memories.get(ctx.d1);
  if (!m) {
    m = { parts: new Map() };
    memories.set(ctx.d1, m);
  }
  return m;
};
const MEMORY_PARTS = 64; // 64 parts of up to 200 KB is under 13 MB of JSON text per isolate
const keyOf = (dataset: string, run: string, part: string) => `${dataset}/${run}/${part}`;

export class PartError extends Error {}

/** Write a batch of parts. A part already stored with the same body writes nothing. Refuses, as "skipped: budget", a
 * batch that would take the day past its share of the write limit (spec 194 D13). */
export async function writeParts(ctx: Ctx, req: PartsRequest): Promise<PartsResponse> {
  if (kindOf(req.dataset) !== "shared_daily")
    throw new PartError(`${req.dataset} is not a shared daily dataset`);
  const rows = req.parts.map((p) => {
    const body = JSON.stringify(p.body ?? null);
    if (new TextEncoder().encode(body).length > PART_MAX_BYTES)
      throw new PartError(`part ${p.part} is over ${PART_MAX_BYTES} bytes`);
    return { part: p.part, body };
  });
  if (rows.length > req.expected_rows)
    throw new PartError(`batch has ${rows.length} parts, declared ${req.expected_rows}`);
  if ((await ctx.writes.used()) + req.expected_rows > D1_DAILY_WRITES * PARTS_WRITE_SHARE)
    return { status: "skipped", reason: "budget" };

  // One statement per part: a row with the same body is left alone (no write), otherwise it is replaced.
  const out = await ctx.d1.batch(
    rows.map((r) =>
      ctx.d1
        .prepare(
          "insert into parts (dataset, run_id, part, body) values (?, ?, ?, ?) on conflict (dataset, run_id, part) do update set body = excluded.body where body is not excluded.body",
        )
        .bind(req.dataset, req.run_id, r.part, r.body),
    ),
  );
  const written = out.reduce(
    (n: number, r: { meta?: { changes?: number } }) => n + ((r.meta?.changes ?? 0) > 0 ? 1 : 0),
    0,
  );
  const mem = memoryOf(ctx);
  for (const r of rows) mem.parts.delete(keyOf(req.dataset, req.run_id, r.part));
  return { status: "ok", written, unchanged: rows.length - written };
}

/** One part of a run, parsed, or null when it is not stored. One row read; none when this isolate holds it. */
export async function readPartAt<T = unknown>(
  ctx: Ctx,
  dataset: string,
  run: string,
  part: string,
): Promise<T | null> {
  const mem = memoryOf(ctx);
  const k = keyOf(dataset, run, part);
  if (mem.parts.has(k)) return mem.parts.get(k) as T;
  const r = (await ctx.d1
    .prepare("select body from parts where dataset = ? and run_id = ? and part = ?")
    .bind(dataset, run, part)
    .first()) as { body: string } | null;
  if (!r) return null;
  const body = JSON.parse(r.body) as T;
  if (mem.parts.size >= MEMORY_PARTS) mem.parts.clear();
  mem.parts.set(k, body);
  return body;
}

/** One part of the dataset's current run (the pointer's, itself kept 30 s in memory). Null before the first run. */
export async function readPart<T = unknown>(
  ctx: Ctx,
  dataset: string,
  part: string,
): Promise<T | null> {
  const p = await currentPointer(ctx, dataset);
  return p ? readPartAt<T>(ctx, dataset, p.runId, part) : null;
}
