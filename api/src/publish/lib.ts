// Shared by the publishing door and every reader: the registry lookup and each dataset's current-run
// pointer (cached a short while, so a repeat visit costs no D1 read).
import { type Dataset, datasets as registry } from "@stockpilot/contract";
import type { Ctx } from "../app";

export type Datasets = Record<string, Dataset>;
export const defaultDatasets = registry as unknown as Datasets;

export const lookup = (all: Datasets, name: string): Dataset | undefined =>
  Object.hasOwn(all, name) ? all[name] : undefined;

export type Pointer = {
  dataset: string;
  runId: string;
  previousRunId: string | null;
  asOf: string;
  publishedAt: string;
  rows: number;
  summary: Record<string, unknown>;
};

/** How long a pointer read is reused. Another isolate's publish shows up at most this late. */
export const POINTER_TTL_MS = 30_000;

type Memory = { pointers: Map<string, { at: number; p: Pointer | null }> };
const memories = new WeakMap<object, Memory>();
const memoryOf = (ctx: Ctx): Memory => {
  let m = memories.get(ctx.d1);
  if (!m) {
    m = { pointers: new Map() };
    memories.set(ctx.d1, m);
  }
  return m;
};

type PointerRow = {
  dataset: string;
  run_id: string;
  previous_run_id: string | null;
  as_of: string;
  published_at: string;
  rows: number;
  summary: string;
};

/** The pointer this isolate holds for the dataset if it is still fresh (null: no run yet), else undefined. No trip. */
export function peekPointer(ctx: Ctx, dataset: string): Pointer | null | undefined {
  const hit = memoryOf(ctx).pointers.get(dataset);
  return hit && ctx.now().getTime() - hit.at < POINTER_TTL_MS ? hit.p : undefined;
}

export async function currentPointer(ctx: Ctx, dataset: string): Promise<Pointer | null> {
  const mem = memoryOf(ctx);
  const hit = mem.pointers.get(dataset);
  if (hit && ctx.now().getTime() - hit.at < POINTER_TTL_MS) return hit.p;
  const row = (await ctx.d1
    .prepare("select * from pointers where dataset = ?")
    .bind(dataset)
    .first()) as PointerRow | null;
  const p: Pointer | null = row
    ? {
        dataset: row.dataset,
        runId: row.run_id,
        previousRunId: row.previous_run_id,
        asOf: row.as_of,
        publishedAt: row.published_at,
        rows: row.rows,
        summary: JSON.parse(row.summary) as Record<string, unknown>,
      }
    : null;
  mem.pointers.set(dataset, { at: ctx.now().getTime(), p });
  return p;
}

/** Called when a run is published: this isolate forgets the old pointer and answers at once. */
export function forget(ctx: Ctx, dataset: string) {
  const mem = memoryOf(ctx);
  mem.pointers.delete(dataset);
}
