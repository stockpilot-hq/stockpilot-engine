// The read module over Parts (spec 293): the one way a route reads shared data. A route asks for a dataset's whole Part,
// for the slice rows of some stocks, or for every stock; it does not know part names, slices or runs. A dataset with no
// run published yet reads as empty: there is no older store to fall back to, so the screen says it has nothing.
//
// Layout (brief D4, D10): a small dataset is one part `all` with body {rows:[...]}; a per-stock dataset is `meta` {n}
// plus slices `s0000`.. where the slice of a symbol is crc32(symbol utf8) % n. Every slice a call needs is read side by
// side, so a read is one trip for `meta` (the pointer is read in the same statement, and kept 30 s in memory) and one for all the
// slices, never one per slice; a repeat read in the same isolate costs no trip at all.
import type { Ctx } from "../app";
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

/** Every row of a dataset, whichever way it is laid out: the part `all` (and `all1`.. when a dataset outgrew one part), or
 * the slices of a per-stock dataset. The parts are read side by side. Empty before the first run. */
export async function readRows<T = Record<string, unknown>>(
  ctx: Ctx,
  dataset: string,
): Promise<T[]> {
  const meta = await readCurrent<{ n?: number; parts?: string[] }>(ctx, dataset, "meta");
  if (!meta) return readDataset<T>(ctx, dataset);
  const listed = meta.body.parts?.filter((p) => /^(all\d*|s\d{4})$/.test(p));
  const names =
    listed ??
    (meta.body.n && meta.body.n > 0
      ? Array.from({ length: meta.body.n }, (_, i) => `s${String(i).padStart(4, "0")}`)
      : ["all"]);
  return (await slices<Rows<T>>(ctx, dataset, meta.run, names)).flatMap((p) => p.rows);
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

export const sliceName = (symbol: string, n: number) =>
  `s${String(crc32(symbol) % n).padStart(4, "0")}`;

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
