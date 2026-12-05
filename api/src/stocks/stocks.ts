// Stock data access: the newest stored close of each symbol.
import type { D1Like } from "../app";

export type LatestClose = {
  symbol: string;
  exchange: string;
  date: string;
  close: number;
  prev_close: number | null;
};

/** The newest stored close of each symbol, NSE winning a tie on the day. Reads two primary-key rows per symbol. */
export async function latestCloses(d1: D1Like, symbols: string[]): Promise<LatestClose[]> {
  const sql =
    "select symbol, exchange, date, close, prev_close from stock_history where symbol = ? and exchange = ? order by date desc limit 1";
  // One batch per 40 symbols, the batches side by side.
  const parts: string[][] = [];
  for (let i = 0; i < symbols.length; i += 40) parts.push(symbols.slice(i, i + 40));
  const got = await Promise.all(
    parts.map(async (part) => {
      const res = (await d1.batch(
        part.flatMap((s) => [d1.prepare(sql).bind(s, "NSE"), d1.prepare(sql).bind(s, "BSE")]),
      )) as { results: LatestClose[] }[];
      const rows: LatestClose[] = [];
      part.forEach((_, k) => {
        const nse = res[2 * k]?.results[0];
        const bse = res[2 * k + 1]?.results[0];
        const best = nse && (!bse || nse.date >= bse.date) ? nse : bse;
        if (best) rows.push(best);
      });
      return rows;
    }),
  );
  return got.flat();
}
