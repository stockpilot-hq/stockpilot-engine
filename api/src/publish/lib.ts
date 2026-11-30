// Shared by the publishing door and every pane: the registry lookup, each dataset's current-run
// pointer (cached a short while, so a repeat visit costs no D1 read) and the pane answer helper
// (ETag = run id, 304 with no read, edge cache when the platform has one).
import { type Dataset, datasets as registry } from "@stockpilot/contract";
import type { Context } from "hono";
import type { Ctx } from "../app";
import { isDbLimit } from "../db/limit";
import { noteKv } from "../db/paused";
import { kvHead } from "./partkv";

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
  file: string | null;
  summary: Record<string, unknown>;
};

/** How long a pointer read is reused. Another isolate's publish shows up at most this late. */
export const POINTER_TTL_MS = 30_000;

type Memory = {
  pointers: Map<string, { at: number; p: Pointer | null }>;
  panes: Map<string, Response>;
};
const memories = new WeakMap<object, Memory>();
const memoryOf = (ctx: Ctx): Memory => {
  let m = memories.get(ctx.d1);
  if (!m) {
    m = { pointers: new Map(), panes: new Map() };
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
  file: string | null;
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
  let row: PointerRow | null;
  try {
    row = (await ctx.d1
      .prepare("select * from pointers where dataset = ?")
      .bind(dataset)
      .first()) as PointerRow | null;
  } catch (e) {
    if (!isDbLimit(e)) throw e;
    // The database refuses: the dataset's KV copy says which run was last good and when (not cached here).
    const h = await kvHead(ctx, dataset);
    if (!h) {
      if (!ctx.trace) throw e;
      ctx.trace.paused = true;
      return null;
    }
    noteKv(ctx, h.at);
    return {
      dataset,
      runId: h.run_id,
      previousRunId: null,
      asOf: h.at.slice(0, 10),
      publishedAt: h.at,
      rows: 0,
      file: null,
      summary: {},
    };
  }
  const p: Pointer | null = row
    ? {
        dataset: row.dataset,
        runId: row.run_id,
        previousRunId: row.previous_run_id,
        asOf: row.as_of,
        publishedAt: row.published_at,
        rows: row.rows,
        file: row.file,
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
  for (const k of mem.panes.keys()) if (k.startsWith(`${dataset}/`)) mem.panes.delete(k);
}

/** `stamp` is set for a run that carried the served rows forward unchanged: the run id stays, so the stamp tells the browser the answer moved. */
export const etagOf = (dataset: string, runId: string, stamp?: string) =>
  `"${dataset}-${runId}${stamp ? `-${stamp}` : ""}"`;

const edge = ():
  | { match(k: string): Promise<Response | undefined>; put(k: string, r: Response): Promise<void> }
  | undefined => (globalThis as { caches?: { default?: never } }).caches?.default;

/**
 * Answer a pane from one dataset's current run. The run id is the ETag: a browser holding it gets a
 * 304 and nothing is read. The built answer is kept (edge cache where it works, else this isolate)
 * under the run id, so it is served until the pointer moves. `variant` names the pane's own query.
 */
export async function servePane(
  ctx: Ctx,
  c: Context,
  dataset: Dataset,
  render: (p: Pointer | null) => Promise<unknown>,
  variant = "",
): Promise<Response> {
  const p = await currentPointer(ctx, dataset.name);
  const headers = { "cache-control": "private, no-cache", "content-type": "application/json" };
  if (p) {
    const carried = typeof p.summary.carried === "string" ? p.publishedAt : undefined;
    const tag = etagOf(dataset.name, p.runId, carried);
    if (c.req.header("if-none-match") === tag)
      return new Response(null, {
        status: 304,
        headers: { etag: tag, "cache-control": headers["cache-control"] },
      });
    const key = `${dataset.name}/${p.runId}${carried ? `@${carried}` : ""}/${variant}`;
    const mem = memoryOf(ctx);
    const e = dataset.visibility === "private" ? undefined : edge();
    const kept = mem.panes.get(key) ?? (await e?.match(`https://pane.invalid/${key}`));
    if (kept) return kept.clone();
    const res = new Response(JSON.stringify(await render(p)), {
      headers: { ...headers, etag: tag },
    });
    if (mem.panes.size > 200) mem.panes.clear();
    mem.panes.set(key, res.clone());
    await e?.put(`https://pane.invalid/${key}`, res.clone());
    return res;
  }
  return new Response(JSON.stringify(await render(null)), { headers });
}
