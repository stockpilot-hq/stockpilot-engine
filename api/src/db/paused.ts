// What a screen does while the database refuses (#256). The route runs on a per-request copy of the Ctx that carries a
// `trace`. A read that needs the database goes through `orPaused`: under the limit it gives its fallback and marks the
// answer paused. A Part read answered from the KV copy notes that copy's time. `answer` then sends the screen's usual
// JSON with two headers: `x-sp-paused` (some data is paused until 5:30 am) and `x-data-as-of` (the oldest copy used).
// The contract types stay as they are (D1): the web draws the words.
import type { Context } from "hono";
import type { Ctx } from "../app";
import { kvHead } from "../publish/partkv";
import { AS_OF_HEADER } from "../screens/serve";
import { isDbLimit } from "./limit";

export const PAUSED_HEADER = "x-sp-paused";

export type Trace = { paused: boolean; asOf: string | null };
export type Traced = Ctx & { trace: Trace };

export const traced = (ctx: Ctx): Traced => ({ ...ctx, trace: { paused: false, asOf: null } });

/** A KV copy was used: the answer is as old as the oldest copy. */
export function noteKv(ctx: { trace?: Trace }, at: string): void {
  const t = ctx.trace;
  if (t && (!t.asOf || at < t.asOf)) t.asOf = at;
}

/** Run a read that needs the database. Under the limit: the fallback, and the answer says some data is paused. */
export async function orPaused<T>(ctx: Ctx, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    // A route that did not opt in (no trace) keeps the refusal: its 503 carries the db_limit header.
    if (!isDbLimit(e) || !ctx.trace) throw e;
    ctx.trace.paused = true;
    return fallback;
  }
}

/** The screen's JSON, with the paused and as-of headers when the database refused. `datasets` name the Parts the
 * screen draws on: a paused answer with no copy read yet is dated by the oldest of their KV copies. */
export async function answer(
  c: Context,
  ctx: Traced,
  body: unknown,
  datasets: readonly string[],
): Promise<Response> {
  const { trace } = ctx;
  if (trace.paused && !trace.asOf)
    for (const d of datasets) {
      const h = await kvHead(ctx, d);
      if (h) noteKv(ctx, h.at);
    }
  const headers: Record<string, string> = {};
  if (trace.paused) headers[PAUSED_HEADER] = "1";
  if (trace.asOf) headers[AS_OF_HEADER] = trace.asOf;
  return c.json(body, 200, headers);
}
