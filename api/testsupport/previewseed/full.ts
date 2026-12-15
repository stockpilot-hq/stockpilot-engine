// Full-size seed (brief D11): about 8,000 stocks in the shard screens, the size production has, so the row budget test and
// `SEED=full pnpm dev:local` see what a screen costs at real scale. Invented names only; run after `seedScreens`, which it
// extends in place (the same run, more stocks in each shard).
import {
  BUNDLE_SCREEN,
  type EveryStockBundle,
  type StockListRow,
  type StockShardScreen,
  screenKey,
  type TodayScreen,
} from "@stockpilot/contract";
import type { SqliteD1 } from "../../../adapters/src/core";
import {
  FULL_LIST,
  inventedEvents,
  inventedName,
  inventedRow,
  listSymbol,
  listWrites,
} from "./lists";
import { DEMO_RUN, type ShardStock, shardWrites } from "./shards";

export const FULL_STOCKS = 8000;

type D1 = Pick<SqliteD1, "raw">;

/** The stocks the stored shard screens and the bundle hold, as the seed wrote them. */
function storedStocks(r: D1["raw"]): { stocks: ShardStock[]; day: string } {
  const rows = r.prepare("select body from screen_store where key like '%:stock-%'").all() as {
    body: string;
  }[];
  const stored = r
    .prepare("select body from screen_store where key = ?")
    .get(screenKey(DEMO_RUN, BUNDLE_SCREEN)) as { body: string } | undefined;
  const lines = stored ? (JSON.parse(stored.body) as EveryStockBundle).body.stocks : {};
  let day = "";
  const stocks = rows.flatMap(({ body }) => {
    const screen = JSON.parse(body) as StockShardScreen;
    day = screen.as_of ?? day;
    return Object.values(screen.body.stocks).flatMap((e) => {
      const line = lines[e.head?.symbol ?? ""];
      if (!e.head || !line) return [];
      const { head: _h, ...sections } = e;
      return {
        sections,
        symbol: e.head.symbol,
        name: e.head.name,
        isin: e.head.isin ?? "",
        close: line.close,
        prev_close: line.prev_close,
        call:
          line.verdict && line.chance !== null
            ? { verdict: line.verdict, chance: line.chance }
            : null,
      } satisfies ShardStock;
    });
  });
  return { stocks, day };
}

export function seedFull(d1: D1, opts: { stocks?: number } = {}): { stocks: number } {
  const target = opts.stocks ?? FULL_STOCKS;
  const r = d1.raw;
  const { stocks, day } = storedStocks(r);
  if (stocks.length === 0) throw new Error("seedFull runs after seedScreens");
  const have = stocks.length;
  for (let i = 0; i < Math.max(0, target - have); i++) {
    const symbol = listSymbol(i);
    stocks.push({
      symbol,
      name: inventedName(symbol),
      isin: `DEMO${String(have + i).padStart(8, "0")}`,
      close: 100 + (i % 900),
      prev_close: 100 + (i % 900) - 1,
      call: null,
    });
  }
  // The list screens (Today, Watchlist) grow to a real day's size too: the demo companies' rows, then one invented row per invented stock.
  const today = r
    .prepare("select body from screen_store where key = ?")
    .get(screenKey(DEMO_RUN, "today")) as { body: string } | undefined;
  const companies: StockListRow[] = today
    ? ((JSON.parse(today.body) as TodayScreen).body.sections.stocks?.stocks ?? [])
    : [];
  const listed = [...companies];
  for (let i = 0; listed.length < Math.min(FULL_LIST, stocks.length); i++) {
    const s = stocks[have + i] as ShardStock;
    listed.push(inventedRow(i, day, s.isin));
  }
  r.exec("begin");
  try {
    r.exec("delete from screen_store where key like '%:stock-%'");
    const put = r.prepare(
      "insert into screen_store (key, body) values (?, ?) on conflict(key) do update set body = excluded.body",
    );
    for (const [key, body] of shardWrites(stocks, day)) put.run(key, body);
    if (companies.length)
      for (const [key, body] of listWrites(listed, day, inventedEvents(listed, 300, day)))
        put.run(key, body);
    r.exec("commit");
  } catch (e) {
    r.exec("rollback");
    throw e;
  }
  return { stocks: stocks.length };
}
