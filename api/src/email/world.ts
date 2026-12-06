// Test world for the morning email: the real app over an in-memory D1 and an in-memory screen store holding a published `today`
// screen (stocks, filings, indices) the way the stock_list and events Jobs publish it, plus invented holdings and a watchlist.
import { type EventRow, RUN_POINTER_KEY, screenKey } from "@stockpilot/contract";
import { memoryKv } from "../controls/controls";
import { kvScreenStore } from "../screenstore/store";
import { makeApp } from "../testkit";

export const NOW = () => new Date("2026-12-04T05:00:00Z");

type D1 = { prepare(sql: string): { bind(...v: unknown[]): { run(): Promise<unknown> } } };

export async function world(opts: {
  stocks: {
    symbol: string;
    close: number;
    verdict?: string;
    chance?: number | null;
    stop?: number | null;
  }[];
  held?: { symbol: string; quantity: number }[];
  watched?: string[];
  events?: EventRow[];
  indices?: unknown;
  moneyLeft?: number;
  /** Publish no run at all: a Worker before the first Job run. */
  unpublished?: boolean;
}) {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { SCREENS: kv } as never });
  await t.app.request("/api/ping");
  const db = t.db as unknown as D1;
  const run = (sql: string, ...v: unknown[]) =>
    db
      .prepare(sql)
      .bind(...v)
      .run();
  const screen = {
    key: "today",
    as_of: "2026-12-03",
    built_at: "2026-12-03T20:00:00+05:30",
    hash: "e".repeat(64),
    body: {
      version: 1,
      sections: {
        stocks: {
          as_of: "2026-12-03",
          stocks: opts.stocks.map((s) => ({
            symbol: s.symbol,
            isin: `IN${s.symbol}`,
            name: `${s.symbol} Limited`,
            sector: null,
            price: s.close,
            prev_close: s.close - 1,
            price_on: "2026-12-03",
            delivery_pct: null,
            spark: [],
            rank: null,
            verdict: s.verdict ?? "Hold",
            chance: s.chance === undefined ? 0.45 : s.chance,
            stop_at: s.stop ?? null,
            call_on: "2026-12-03",
          })),
        },
        ...(opts.events
          ? {
              events: {
                as_of: "2026-12-03",
                since: "2026-12-01",
                missing_sources: [],
                events: opts.events,
              },
            }
          : {}),
        ...(opts.indices ? { indices: opts.indices } : {}),
      },
    },
  };
  if (!opts.unpublished) {
    const store = kvScreenStore(kv);
    await store.put(screenKey("r1", "today"), JSON.stringify(screen));
    await store.put(RUN_POINTER_KEY, JSON.stringify({ run: "r1" }));
  }
  for (const h of opts.held ?? [])
    await run(
      "insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values ('a','kite','2026-12-02T16:00:00+05:30','stock',?,null,?,50)",
      h.symbol,
      h.quantity,
    );
  for (const s of opts.watched ?? [])
    await run(
      "insert into watchlist (id, kind, name, added_at) values (?, 'stock', null, '2026-12-01T10:00:00+05:30')",
      s,
    );
  if (opts.moneyLeft !== undefined)
    await run(
      "insert into money_budgets (month, amount_inr, updated_at) values ('2026-12', ?, '2026-12-01T10:00:00+05:30')",
      opts.moneyLeft,
    );
  return { t };
}
