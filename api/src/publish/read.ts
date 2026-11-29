// Readers for the part layout the data Jobs publish (brief D4, D10): small datasets are one part `all` with
// body {rows:[...]}; per-stock datasets are `meta` {n} plus slices `s0000`.. where the slice of a symbol is
// crc32(symbol utf8) % n. Each reader returns null when the part is not published yet, so the route falls back
// to its old read of `dataset_rows`.
import type { Ctx } from "../app";
import { readPart } from "./parts";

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
