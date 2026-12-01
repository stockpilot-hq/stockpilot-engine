// The read module over Parts (spec 293): the one way a route reads shared data. A route asks for a dataset's whole Part,
// for the slice rows of some stocks, or for every stock; it does not know part names, slices or runs. A dataset with no
// run published yet reads as empty: there is no older store to fall back to, so the screen says it has nothing.
//
// Layout (brief D4, D10): a small dataset is one part `all` with body {rows:[...]}; a per-stock dataset is `meta` {n}
// plus slices `s0000`.. where the slice of a symbol is crc32(symbol utf8) % n. Every slice a call needs is read side by
// side, so a read is one trip for `meta` (the pointer is read in the same statement, and kept 30 s in memory) and one for all the
// slices, never one per slice; a repeat read in the same isolate costs no trip at all.
import type { Ctx } from "../app";
import { currentPointer } from "./lib";
import { readCurrent, readPartAt } from "./parts";

type Rows<T> = { rows: T[] };

/** All rows of a small dataset. Empty before its first run. */
export async function readDataset<T = Record<string, unknown>>(
  ctx: Ctx,
  dataset: string,
): Promise<T[]> {
  const p = await readCurrent<Rows<T>>(ctx, dataset, "all");
  return p && Array.isArray(p.body.rows) ? p.body.rows : [];
}

/** Every row of a dataset with the date of its run, whichever way it is laid out: the part `all` (and `all1`.. when a
 * dataset outgrew one part), or the slices of a per-stock dataset. The parts are read side by side. `as_of` is null before
 * the first run. A heavy field kept out of the list (a fund's NAVs) is read by `readDetail`. */
export async function readList<T = Record<string, unknown>>(
  ctx: Ctx,
  dataset: string,
): Promise<{ as_of: string | null; rows: T[] }> {
  // `meta` and `all` are asked together: a dataset that is one part `all` is then read in one trip, not two.
  const [meta, whole] = await Promise.all([
    readCurrent<{ n?: number; as_of?: string; parts?: string[] }>(ctx, dataset, "meta"),
    readCurrent<Rows<T>>(ctx, dataset, "all"),
  ]);
  if (!meta) {
    // A dataset written as one part `all` and no `meta`. The pointer is asked only when a run exists.
    const rows = whole && Array.isArray(whole.body.rows) ? whole.body.rows : [];
    return {
      as_of: rows.length ? ((await currentPointer(ctx, dataset))?.asOf ?? null) : null,
      rows,
    };
  }
  const listed = meta.body.parts?.filter((p) => /^(all\d*|s\d{4})$/.test(p));
  const names =
    listed ??
    (meta.body.n && meta.body.n > 0
      ? Array.from({ length: meta.body.n }, (_, i) => `s${String(i).padStart(4, "0")}`)
      : ["all"]);
  const parts = await slices<Rows<T>>(ctx, dataset, meta.run, names);
  return { as_of: meta.body.as_of ?? null, rows: parts.flatMap((p) => p.rows) };
}

/** Every row of a dataset (`readList` without the date). Empty before the first run. */
export async function readRows<T = Record<string, unknown>>(
  ctx: Ctx,
  dataset: string,
): Promise<T[]> {
  return (await readList<T>(ctx, dataset)).rows;
}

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

export const sliceName = (key: string, n: number, prefix = "s") =>
  `${prefix}${String(crc32(key) % n).padStart(4, "0")}`;

/** One row's heavy field (`readList` leaves it out): the detail slice `d0000`.. of its id, or null when the run has none
 * for this id. One trip for the slice, and one for `meta` on a cold isolate. */
export async function readDetail(
  ctx: Ctx,
  dataset: string,
  id: string,
  field: string,
): Promise<string | null> {
  const at = await layout(ctx, dataset);
  if (!at) return null;
  const [part] = await slices<Rows<Record<string, unknown>>>(ctx, dataset, at.run, [
    sliceName(id, at.n, "d"),
  ]);
  const v = part?.rows.find((r) => r.id === id)?.[field];
  return typeof v === "string" ? v : null;
}

/** The current run of a per-stock dataset and its slice count, or null before its first run. */
async function layout(ctx: Ctx, dataset: string): Promise<{ run: string; n: number } | null> {
  const meta = await readCurrent<{ n: number }>(ctx, dataset, "meta");
  return meta && meta.body.n > 0 ? { run: meta.run, n: meta.body.n } : null;
}

/** The slices read side by side; a slice the run does not hold counts as empty. */
async function slices<B>(ctx: Ctx, dataset: string, run: string, names: string[]): Promise<B[]> {
  const got = (await Promise.all(
    names.map((s) => readPartAt<B>(ctx, dataset, run, s)),
  )) as (B | null)[];
  return got.filter((b): b is B => b !== null);
}

/** Ask for the layout of several per-stock datasets together, so the later `readStocks` of each starts at its slices:
 * a screen that reads stocks of three datasets makes one trip for all three layouts instead of one each in turn. */
export async function readLayouts(ctx: Ctx, datasets: string[]): Promise<void> {
  await Promise.all(datasets.map((d) => layout(ctx, d)));
}

/** The rows of a per-stock dataset that belong to these symbols (a stock on both exchanges has two rows). */
export async function readStocks<T extends { symbol?: unknown }>(
  ctx: Ctx,
  dataset: string,
  symbols: string[],
): Promise<T[]> {
  const at = await layout(ctx, dataset);
  if (!at || !symbols.length) return [];
  const want = new Set(symbols);
  const names = [...new Set(symbols.map((s) => sliceName(s, at.n)))];
  const out: T[] = [];
  for (const part of await slices<Rows<T>>(ctx, dataset, at.run, names))
    for (const r of part.rows) if (typeof r.symbol === "string" && want.has(r.symbol)) out.push(r);
  return out;
}

/** Every row of a per-stock dataset (all its slices: a few dozen part reads on a cold isolate, none once the isolate
 * holds them). */
export async function readEveryStock<T = Record<string, unknown>>(
  ctx: Ctx,
  dataset: string,
): Promise<T[]> {
  const at = await layout(ctx, dataset);
  if (!at) return [];
  const names = Array.from({ length: at.n }, (_, i) => `s${String(i).padStart(4, "0")}`);
  return (await slices<Rows<T>>(ctx, dataset, at.run, names)).flatMap((p) => p.rows);
}

/** The day the dataset's current run is as of, or null before its first run. */
export async function readAsOf(ctx: Ctx, dataset: string): Promise<string | null> {
  return (await currentPointer(ctx, dataset))?.asOf ?? null;
}

/** Every dataset with a published run (the run record, not the data). */
export async function readPublished(ctx: Ctx): Promise<string[]> {
  const r = (await ctx.d1.prepare("select dataset from pointers order by dataset").all()) as {
    results: { dataset: string }[];
  };
  return r.results.map((x) => x.dataset);
}

async function rowsAtRun(
  ctx: Ctx,
  dataset: string,
  run: string,
): Promise<Record<string, unknown>[]> {
  const meta = await readPartAt<{ n: number }>(ctx, dataset, run, "meta");
  if (!meta) {
    const all = await readPartAt<Rows<Record<string, unknown>>>(ctx, dataset, run, "all");
    return all?.rows ?? [];
  }
  const names = Array.from({ length: meta.n }, (_, i) => `s${String(i).padStart(4, "0")}`);
  return (await slices<Rows<Record<string, unknown>>>(ctx, dataset, run, names)).flatMap(
    (p) => p.rows,
  );
}

/** A dataset's current run and the run before it, for change marks: the rows of each (the previous is null when there
 * was none or its Parts are gone). A dataset with no run reads as null. */
export async function readRuns(
  ctx: Ctx,
  dataset: string,
): Promise<{
  runId: string;
  current: Record<string, unknown>[];
  previous: Record<string, unknown>[] | null;
} | null> {
  const p = await currentPointer(ctx, dataset);
  if (!p) return null;
  const [current, previous] = await Promise.all([
    rowsAtRun(ctx, dataset, p.runId),
    p.previousRunId ? rowsAtRun(ctx, dataset, p.previousRunId) : Promise.resolve(null),
  ]);
  return { runId: p.runId, current, previous: previous && previous.length ? previous : null };
}

export type HistoryRow = {
  symbol: string;
  exchange: string;
  dates: string[];
  c: (number | null)[];
  p: number | null;
};

/** The last 50 days of closes for these stocks from the `history` Parts (a stock on both exchanges has two rows).
 * `c` lines up with `dates`; `p` is the close before the last traded day. */
export async function readCloses(ctx: Ctx, symbols: string[]): Promise<HistoryRow[]> {
  const at = await layout(ctx, "history");
  if (!at || !symbols.length) return [];
  const want = new Set(symbols);
  const names = [...new Set(symbols.map((s) => sliceName(s, at.n)))];
  const out: HistoryRow[] = [];
  for (const part of await slices<{ dates: string[]; rows: Omit<HistoryRow, "dates">[] }>(
    ctx,
    "history",
    at.run,
    names,
  ))
    for (const r of part.rows) if (want.has(r.symbol)) out.push({ ...r, dates: part.dates });
  return out;
}

/** Read the layout (`meta`) of per-stock datasets side by side, so a later `readStocks`, `readCloses` or `readEveryStock`
 * of them goes straight to its slices. A route starts this together with its first owner reads: the layouts then cost
 * no round trip of their own depth. */
export async function warmStocks(ctx: Ctx, datasets: string[]): Promise<void> {
  // The pointer and the layout are asked together, so both are in memory for the reads that follow.
  await Promise.all(datasets.map((d) => Promise.all([currentPointer(ctx, d), layout(ctx, d)])));
}
