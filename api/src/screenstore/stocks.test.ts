// The Worker's read of stocks from their shard screens (ADR 0020): one pointer read, then one screen read per shard the
// stocks live in. Made-up data only.
import { RUN_POINTER_KEY, screenKey, stockScreenName } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { memoryKv } from "../controls/controls";
import { readStockEntries } from "./reader";
import { kvScreenStore } from "./store";

const head = (symbol: string) => ({
  as_of: "2026-12-04",
  symbol,
  name: `${symbol} Ltd`,
  isin: "INE000A01010",
  exchange: "NSE",
  close: 100,
  prev_close: 99,
  delivery_pct: null,
});

async function stored(symbols: string[]) {
  const kv = memoryKv();
  const store = kvScreenStore(kv);
  await store.put(RUN_POINTER_KEY, '{"run":"r1"}');
  const byShard = new Map<string, Record<string, unknown>>();
  for (const s of symbols) {
    const name = stockScreenName(s);
    byShard.set(name, { ...byShard.get(name), [s]: { head: head(s), calls: [] } });
  }
  for (const [name, stocks] of byShard)
    await store.put(
      screenKey("r1", name),
      JSON.stringify({
        key: name,
        as_of: "2026-12-04",
        hash: "0".repeat(8),
        body: { version: 1, stocks },
      }),
    );
  return { env: { SCREENS: kv } as never, d1: null as never };
}

it("gives each asked stock its entry, however many shards they live in", async () => {
  const ctx = await stored(["TCS", "RELIANCE", "INFY", "ITC"]);
  expect(stockScreenName("TCS")).not.toBe(stockScreenName("RELIANCE"));
  const got = await readStockEntries(ctx, ["TCS", "RELIANCE", "INFY"]);
  expect([...got.keys()].sort()).toEqual(["INFY", "RELIANCE", "TCS"]);
  expect(got.get("TCS")?.head?.name).toBe("TCS Ltd");
});

it("leaves out a stock no shard holds, and a shard that is not stored", async () => {
  const ctx = await stored(["TCS"]);
  const got = await readStockEntries(ctx, ["TCS", "NOSUCH", "RELIANCE"]);
  expect([...got.keys()]).toEqual(["TCS"]);
});

it("reads a shard the last publish did not rewrite at the run the pointer lists for it (#502)", async () => {
  const kv = memoryKv();
  const store = kvScreenStore(kv);
  const name = stockScreenName("TCS");
  await store.put(RUN_POINTER_KEY, JSON.stringify({ run: "r2", screens: { [name]: "r1" } }));
  await store.put(
    screenKey("r1", name),
    JSON.stringify({
      key: name,
      as_of: "2026-12-04",
      hash: "0".repeat(8),
      body: { version: 1, stocks: { TCS: { head: head("TCS"), calls: [] } } },
    }),
  );
  const got = await readStockEntries({ env: { SCREENS: kv } as never, d1: null as never }, ["TCS"]);
  expect(got.get("TCS")?.head?.name).toBe("TCS Ltd");
});

it("reads nothing before any run is published", async () => {
  const kv = memoryKv();
  const ctx = { env: { SCREENS: kv } as never, d1: null as never };
  expect(await readStockEntries(ctx, ["TCS"])).toEqual(new Map());
});
