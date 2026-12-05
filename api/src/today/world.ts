// Test world for the Today build: the real app over an in-memory D1 with stock, events and market Parts published the way the
// Jobs publish them, invented holdings and a watchlist. Used by the Today and morning email tests.
import { payloadDataset, stockPart, type TodayResponse } from "@stockpilot/contract";
import { makeApp } from "../testkit";

export const NOW = () => new Date("2026-12-04T05:00:00Z");

type D1 = { prepare(sql: string): { bind(...v: unknown[]): { run(): Promise<unknown> } } };

const head = (symbol: string, close: number, isin = `IN${symbol}`) => ({
  as_of: "2026-12-03",
  symbol,
  name: `${symbol} Limited`,
  isin,
  exchange: "NSE",
  close,
  prev_close: close - 1,
});
const call = (symbol: string, verdict: string, chance: number | null, stop: number | null) => ({
  as_of: "2026-12-03",
  symbol,
  verdict,
  chance,
  sell_at_once_at: stop,
});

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
  events?: unknown[];
  market?: unknown;
  moneyLeft?: number;
}) {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const db = t.db as unknown as D1;
  const run = (sql: string, ...v: unknown[]) =>
    db
      .prepare(sql)
      .bind(...v)
      .run();
  const publish = async (dataset: string, parts: [string, unknown][]) => {
    await run(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,'r1',null,'2026-12-03','2026-12-03T20:00:00+05:30',1,null,'{}')",
      dataset,
    );
    for (const [part, body] of parts)
      await run(
        "insert into parts (dataset, run_id, part, body) values (?,'r1',?,?)",
        dataset,
        part,
        JSON.stringify(body),
      );
  };
  const envelope = (section: string, symbol: string, body: unknown) => ({
    key: "stock",
    symbol,
    section,
    as_of: "2026-12-03",
    hash: "e".repeat(64),
    body,
  });
  await publish(
    "payload_stock",
    opts.stocks.flatMap((s) => [
      [stockPart(s.symbol, "head"), envelope("head", s.symbol, head(s.symbol, s.close))] as [
        string,
        unknown,
      ],
      [
        stockPart(s.symbol, "call"),
        envelope(
          "call",
          s.symbol,
          call(s.symbol, s.verdict ?? "Hold", s.chance ?? 0.45, s.stop ?? null),
        ),
      ] as [string, unknown],
    ]),
  );
  if (opts.events)
    await publish(payloadDataset("events"), [
      [
        "body",
        {
          key: "events",
          as_of: "2026-12-03",
          hash: "f".repeat(64),
          body: {
            version: 1,
            sections: {
              events: {
                as_of: "2026-12-03",
                since: "2026-12-01",
                missing_sources: [],
                events: opts.events,
              },
            },
          },
        },
      ],
    ]);
  if (opts.market)
    await publish(payloadDataset("market"), [
      [
        "body",
        {
          key: "market",
          as_of: "2026-12-03",
          hash: "b".repeat(64),
          body: { version: 1, sections: opts.market },
        },
      ],
    ]);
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
  const get = async () => (await (await t.app.request("/api/today")).json()) as TodayResponse;
  return { get, t };
}
