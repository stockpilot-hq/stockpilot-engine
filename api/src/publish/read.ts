// Readers for the part layout the data Jobs publish (brief D4, D10): small datasets are one part `all` with
// body {rows:[...]}; per-stock datasets are `meta` {n} plus slices `s0000`.. where the slice of a symbol is
// crc32(symbol utf8) % n. Each reader returns null when the part is not published yet, so the route falls back
// to its old read of `dataset_rows`.
import type { Ctx } from "../app";
import { readPart, readPartAt } from "./parts";
import { currentPointer } from "./lib";

type Rows<T> = { rows: T[] };

/** All rows of a small dataset (one part), or null when no part is published for the current run. */
export async function readAll<T = Record<string, unknown>>(
  ctx: Ctx,
  dataset: string,
): Promise<T[] | null> {
  const p = await readPart<Rows<T>>(ctx, dataset, "all");
  return p && Array.isArray(p.rows) ? p.rows : null;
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

/** The rows of a per-stock dataset that belong to these symbols (two part reads at most per distinct slice), or
 * null when the dataset has no parts yet. Rows carry their symbol in `symbol`. */
export async function readStocks<T extends { symbol?: unknown }>(
  ctx: Ctx,
  dataset: string,
  symbols: string[],
): Promise<T[] | null> {
  const meta = await readPart<{ n: number }>(ctx, dataset, "meta");
  if (!meta || !(meta.n > 0)) return null;
  const want = new Set(symbols);
  const slices = new Set(symbols.map((s) => sliceName(s, meta.n)));
  const out: T[] = [];
  for (const s of slices) {
    const part = await readPart<Rows<T>>(ctx, dataset, s);
    if (!part) return null;
    for (const r of part.rows) if (typeof r.symbol === "string" && want.has(r.symbol)) out.push(r);
  }
  return out;
}

export type HistoryRow = {
  symbol: string;
  exchange: string;
  dates: string[];
  c: (number | null)[];
  p: number | null;
};

/** The last 50 days of closes for these stocks from the `history` parts (a stock on both exchanges has two rows), or
 * null when no history part is published yet. `c` lines up with `dates`; `p` is the close before the last traded day. */
export async function readHistoryParts(ctx: Ctx, symbols: string[]): Promise<HistoryRow[] | null> {
  const meta = await readPart<{ n: number }>(ctx, "history", "meta");
  if (!meta || !(meta.n > 0)) return null;
  const want = new Set(symbols);
  const out: HistoryRow[] = [];
  for (const s of new Set(symbols.map((x) => sliceName(x, meta.n)))) {
    const part = await readPart<{ dates: string[]; rows: Omit<HistoryRow, "dates">[] }>(
      ctx,
      "history",
      s,
    );
    if (!part) return null;
    for (const r of part.rows) if (want.has(r.symbol)) out.push({ ...r, dates: part.dates });
  }
  return out;
}

/** Every row of a per-stock dataset (all its slices: a few dozen part reads on a cold isolate, none once the
 * isolate holds them), or null when the dataset has no complete set of parts yet. Used by search. */
export async function readEveryStock<T = Record<string, unknown>>(
  ctx: Ctx,
  dataset: string,
): Promise<T[] | null> {
  const p = await currentPointer(ctx, dataset);
  if (!p) return null;
  const meta = await readPartAt<{ n: number }>(ctx, dataset, p.runId, "meta");
  if (!meta || !(meta.n > 0)) return null;
  const out: T[] = [];
  for (let i = 0; i < meta.n; i++) {
    const part = await readPartAt<Rows<T>>(ctx, dataset, p.runId, `s${String(i).padStart(4, "0")}`);
    if (!part) return null;
    out.push(...part.rows);
  }
  return out;
}
