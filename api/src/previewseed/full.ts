// Full-size seed (brief D11): about 8,000 stocks in the shard screens, the size production has, so the row budget test and
// `SEED=full pnpm dev:local` see what a screen costs at real scale. Invented names only; run after `seedScreens`, which it
// extends in place (the same run, more stocks in each shard).
import type { StockShardScreen } from "@stockpilot/contract";
import type { SqliteD1 } from "../../../adapters/src/core";
import { type ShardStock, shardWrites } from "./shards";

export const FULL_STOCKS = 8000;

type D1 = Pick<SqliteD1, "raw">;

/** A short made-up symbol that cannot be a real one: `ZZ` plus a base-26 counter. */
export const fullSymbol = (i: number) => {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `ZZ${s.padStart(3, "A")}`;
};

/** The stocks the stored shard screens hold, as the seed wrote them. */
function storedStocks(r: D1["raw"]): { stocks: ShardStock[]; day: string } {
  const rows = r.prepare("select body from screen_store where key like '%stock-%'").all() as {
    body: string;
  }[];
  let day = "";
  const stocks = rows.flatMap(({ body }) => {
    const screen = JSON.parse(body) as StockShardScreen;
    day = screen.as_of ?? day;
    return Object.values(screen.body.stocks).flatMap((e) => {
      const call = e.calls[0];
      if (!e.head) return [];
      return {
        symbol: e.head.symbol,
        name: e.head.name,
        isin: e.head.isin ?? "",
        close: e.head.close,
        prev_close: e.head.prev_close,
        call:
          call &&
          call.chance !== null &&
          call.could_rise_to !== null &&
          call.sell_at_once_at !== null
            ? {
                verdict: call.verdict,
                chance: call.chance,
                could_rise_to: call.could_rise_to,
                sell_at_once_at: call.sell_at_once_at,
              }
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
    const symbol = fullSymbol(i);
    stocks.push({
      symbol,
      name: `Invented Company ${symbol}`,
      isin: `DEMO${String(have + i).padStart(8, "0")}`,
      close: 100 + (i % 900),
      prev_close: 100 + (i % 900) - 1,
      call: null,
    });
  }
  r.exec("begin");
  try {
    r.exec("delete from screen_store");
    const put = r.prepare(
      "insert into screen_store (key, body) values (?, ?) on conflict(key) do update set body = excluded.body",
    );
    for (const [key, body] of shardWrites(stocks, day)) put.run(key, body);
    r.exec("commit");
  } catch (e) {
    r.exec("rollback");
    throw e;
  }
  return { stocks: stocks.length };
}
