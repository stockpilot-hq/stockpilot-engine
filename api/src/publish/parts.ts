// The parts store (brief D3, D4, D13): shared daily data as a few JSON rows keyed (dataset, run, part), each under
// 200 KB. `writeParts` is the one writer (the ingest door calls it); `readPart` is the one reader: one row by key, kept
// in this isolate's memory by run, so a repeat read costs no database row at all.
import {
  type DataKind,
  kindOf,
  PART_MAX_BYTES,
  type PartsRequest,
  type PartsResponse,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { currentPointer, POINTER_TTL_MS, peekPointer } from "./lib";

type Memory = { parts: Map<string, unknown>; current: Map<string, { run: string; at: number }> };
const memories = new WeakMap<object, Memory>();
const memoryOf = (ctx: Ctx): Memory => {
  let m = memories.get(ctx.d1);
  if (!m) {
    m = { parts: new Map(), current: new Map() };
    memories.set(ctx.d1, m);
  }
  return m;
};
const MEMORY_PARTS = 64; // 64 parts of up to 200 KB is under 13 MB of JSON text per isolate
const keyOf = (dataset: string, run: string, part: string) => `${dataset}/${run}/${part}`;

export class PartError extends Error {}

/** Write a batch of parts. A part already stored with the same body writes nothing. */
export async function writeParts(
  ctx: Ctx,
  req: PartsRequest,
  kind: DataKind | undefined = kindOf(req.dataset),
): Promise<PartsResponse> {
  if (kind !== "published_data") throw new PartError(`${req.dataset} is not published data`);
  const rows = req.parts.map((p) => {
    const body = JSON.stringify(p.body ?? null);
    if (new TextEncoder().encode(body).length > PART_MAX_BYTES)
      throw new PartError(`part ${p.part} is over ${PART_MAX_BYTES} bytes`);
    return { part: p.part, body };
  });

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
  return remember(ctx, k, JSON.parse(r.body) as T);
}

function remember<T>(ctx: Ctx, key: string, body: T): T {
  const mem = memoryOf(ctx);
  if (mem.parts.size >= MEMORY_PARTS) mem.parts.clear();
  mem.parts.set(key, body);
  return body;
}

/** One part of the dataset's current run, with the run it belongs to. One trip when this isolate holds neither the
 * pointer nor the part: the run is chosen by the pointer inside the same statement. Null before the first run. */
export async function readCurrent<T = unknown>(
  ctx: Ctx,
  dataset: string,
  part: string,
): Promise<{ run: string; body: T } | null> {
  const mem = memoryOf(ctx);
  // A part read this way a moment ago names its run: the repeat costs no trip (the 30 s the pointer is kept for).
  const seen = mem.current.get(`${dataset}/${part}`);
  if (seen && ctx.now().getTime() - seen.at < POINTER_TTL_MS) {
    const held = mem.parts.get(keyOf(dataset, seen.run, part));
    if (held !== undefined) return { run: seen.run, body: held as T };
  }
  if (peekPointer(ctx, dataset) === undefined) {
    const r = (await ctx.d1
      .prepare(
        "select run_id, body from parts where dataset = ? and part = ? and run_id = (select run_id from pointers where dataset = ?)",
      )
      .bind(dataset, part, dataset)
      .first()) as { run_id: string; body: string } | null;
    if (r) {
      mem.current.set(`${dataset}/${part}`, { run: r.run_id, at: ctx.now().getTime() });
      return {
        run: r.run_id,
        body: remember(ctx, keyOf(dataset, r.run_id, part), JSON.parse(r.body) as T),
      };
    }
  }
  // The pointer is held, or the one statement found nothing (no run yet, or the run lacks this part): the pointer says which.
  const p = await currentPointer(ctx, dataset);
  const body = p ? await readPartAt<T>(ctx, dataset, p.runId, part) : null;
  return p && body !== null ? { run: p.runId, body } : null;
}

/** One part of the dataset's current run (the pointer's, itself kept 30 s in memory). Null before the first run. */
export async function readPart<T = unknown>(
  ctx: Ctx,
  dataset: string,
  part: string,
): Promise<T | null> {
  const p = await currentPointer(ctx, dataset);
  return p ? await readPartAt<T>(ctx, dataset, p.runId, part) : null;
}

const MANY_AT_A_TIME = 90; // D1 allows 100 bound values in a statement

/** Several parts of the dataset's current run, parsed, by part name: the run is chosen by the pointer inside each statement,
 * so no pointer read comes first. One trip however many parts are asked for (statements of 90 side by side); a part that
 * is not stored is absent from the map. */
export async function readCurrentMany<T = unknown>(
  ctx: Ctx,
  dataset: string,
  parts: string[],
): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  const want = [...new Set(parts)];
  const chunks: string[][] = [];
  for (let i = 0; i < want.length; i += MANY_AT_A_TIME)
    chunks.push(want.slice(i, i + MANY_AT_A_TIME));
  const got = await Promise.all(
    chunks.map(
      async (c) =>
        (await ctx.d1
          .prepare(
            `select part, body from parts where dataset = ? and run_id = (select run_id from pointers where dataset = ?) and part in (${c.map(() => "?").join(",")})`,
          )
          .bind(dataset, dataset, ...c)
          .all()) as { results: { part: string; body: string }[] },
    ),
  );
  for (const r of got) for (const row of r.results) out.set(row.part, JSON.parse(row.body) as T);
  return out;
}
