// Stock data access: the universe (current run of the `universe` dataset), the stored history, the load Job.
import {
  type CloseRow,
  type HistoryPost,
  searchStocks,
  type UniverseRow,
  universeRowCheck,
} from "@stockpilot/contract";
import type { Ctx, D1Like } from "../app";
import { readEveryStock, readStocks } from "../publish/read";

/** Every stock of the universe Parts whose row passes its check. Empty before the first run. */
export async function loadUniverse(ctx: Ctx): Promise<UniverseRow[]> {
  return (await readEveryStock<UniverseRow>(ctx, "universe")).filter((u) => !universeRowCheck(u));
}

/** Search by symbol or name (the one ranking, in the contract, shared with the browser's search). */
export const searchUniverse = (rows: UniverseRow[], q: string, limit = 20): UniverseRow[] =>
  searchStocks(rows, q, limit);

/** One stock by symbol, from its slice of the universe Parts; the NSE row when it trades on both exchanges. */
export async function findStock(ctx: Ctx, symbol: string): Promise<UniverseRow | null> {
  const hits = (await readStocks<UniverseRow>(ctx, "universe", [symbol.toUpperCase()])).filter(
    (u) => !universeRowCheck(u),
  );
  return hits.find((u) => u.exchange === "NSE") ?? hits[0] ?? null;
}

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

/**
 * Store a stock's days. A day already held with the same values writes nothing (the daily run re-sends the last 5 days
 * for every stock; only a new or corrected day costs a row). Returns how many days came in and how many rows were written.
 */
export async function storeHistory(
  d1: D1Like,
  post: HistoryPost,
): Promise<{ received: number; written: number }> {
  const stmt = d1.prepare(
    `insert into stock_history (symbol, exchange, date, open, high, low, close, prev_close, volume)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(symbol, exchange, date) do update set open = excluded.open, high = excluded.high, low = excluded.low,
       close = excluded.close, prev_close = excluded.prev_close, volume = excluded.volume
     where stock_history.open is not excluded.open or stock_history.high is not excluded.high
       or stock_history.low is not excluded.low or stock_history.close is not excluded.close
       or stock_history.prev_close is not excluded.prev_close or stock_history.volume is not excluded.volume`,
  );
  let written = 0;
  const rows = post.rows;
  for (let i = 0; i < rows.length; i += 50)
    written += (
      (await d1.batch(
        rows
          .slice(i, i + 50)
          .map((r) =>
            stmt.bind(
              post.symbol,
              post.exchange,
              r.date,
              r.open,
              r.high,
              r.low,
              r.close,
              r.prev_close,
              r.volume,
            ),
          ),
      )) as { meta?: { rows_written?: number } }[]
    ).reduce((n, r) => n + (r.meta?.rows_written ?? 0), 0);
  return { received: rows.length, written };
}

export async function readHistory(
  d1: D1Like,
  symbol: string,
  exchange: string,
  from?: string,
): Promise<CloseRow[]> {
  const r = (await d1
    .prepare(
      "select date, open, high, low, close, prev_close, volume from stock_history where symbol = ? and exchange = ? and date >= ? order by date",
    )
    .bind(symbol, exchange, from ?? "0000-00-00")
    .all()) as { results: CloseRow[] };
  return r.results;
}

/** The long series for a tracked stock (the blob the Job stored) followed by the newer days stock_history holds, or
 * stock_history alone when there is no blob. One round trip: the blob and the days after its `as_of` are read side by side. */
export async function readSeries(
  d1: D1Like,
  symbol: string,
  exchange: string,
): Promise<CloseRow[]> {
  const [blob, days] = (await Promise.all([
    d1
      .prepare("select body from stock_series where symbol = ? and exchange = ?")
      .bind(symbol, exchange)
      .all(),
    d1
      .prepare(
        `select date, open, high, low, close, prev_close, volume from stock_history where symbol = ? and exchange = ?
         and date >= coalesce((select date(as_of, '+1 day') from stock_series where symbol = ? and exchange = ?), '0000-00-00') order by date`,
      )
      .bind(symbol, exchange, symbol, exchange)
      .all(),
  ])) as { results: ({ body: string } & CloseRow)[] }[];
  const body = (blob?.results[0] as { body: string } | undefined)?.body;
  const old = body
    ? (
        JSON.parse(body) as [
          string,
          number | null,
          number | null,
          number | null,
          number,
          number | null,
          number | null,
        ][]
      ).map(
        ([date, open, high, low, close, prev_close, volume]) =>
          ({ date, open, high, low, close, prev_close, volume }) as CloseRow,
      )
    : [];
  return [...old, ...((days?.results ?? []) as CloseRow[])];
}
