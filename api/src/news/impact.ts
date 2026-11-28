// The one way to read news impact. Every consumer (refresh triggers, forecast levels and bands, change marks,
// In today's news, near-live picks, exposure, the nightly note) reads through here, never the raw sector tag.
import type { NewsImpactRow } from "@stockpilot/contract";
import type { D1Like } from "../app";
import { chunks } from "../db/chunk";

type Raw = Omit<NewsImpactRow, "sector_only"> & { sector_only: number };
const shape = (r: Raw): NewsImpactRow => ({ ...r, sector_only: r.sector_only === 1 });

/** Impact rows for these stocks (all stocks when none given) judged at or after `since`, newest first. */
export async function readImpact(
  d1: D1Like,
  opts: { symbols?: string[]; since?: string; limit?: number } = {},
): Promise<NewsImpactRow[]> {
  const symbols = [...new Set((opts.symbols ?? []).map((s) => s.toUpperCase()))];
  const limit = opts.limit ?? 500;
  const run = async (part: string[]): Promise<Raw[]> => {
    const where = [opts.since ? "judged_at >= ?" : "1 = 1"];
    const bind: unknown[] = opts.since ? [opts.since] : [];
    if (part.length) {
      where.push(`symbol in (${part.map(() => "?").join(",")})`);
      bind.push(...part);
    }
    const r = (await d1
      .prepare(
        `select id, item_id, symbol, exchange, relation, direction, size, sector_only, why_en, why_bn, weight, judged_at from news_impact where ${where.join(" and ")} order by judged_at desc, weight desc limit ?`,
      )
      .bind(...bind, limit)
      .all()) as { results: Raw[] };
    return r.results;
  };
  // One query per part of the list (D1 binds 100 values at most); the parts merge, newest first, and the limit applies after.
  const parts = symbols.length ? chunks(symbols) : [[]];
  const rows: Raw[] = [];
  for (const part of parts) rows.push(...(await run(part)));
  if (parts.length > 1)
    rows.sort(
      (a, b) =>
        (a.judged_at < b.judged_at ? 1 : a.judged_at > b.judged_at ? -1 : 0) || b.weight - a.weight,
    );
  return rows.slice(0, limit).map(shape);
}
