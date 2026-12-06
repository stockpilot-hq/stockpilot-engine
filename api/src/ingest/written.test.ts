// The ingest door says how many rows changed the table, so a Job can tell "42 read, 3 already there".
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

const trade = (key: string, qty: number) => ({
  trade_key: key,
  account: "primary",
  source: "tradebook",
  source_ref: key,
  kind: "stock",
  symbol: "TSTCO",
  isin: "TEST000000001",
  side: "buy",
  trade_date: "2026-11-20",
  quantity: qty,
  price: 10,
});

it("a row already stored with the same values is accepted and not written", async () => {
  const t = await makeApp();
  await t.app.request("/api/ping");
  const send = async (rows: unknown[]) =>
    (
      await t.signed("POST", "/api/ingest", {
        table: "document_trades",
        run_id: "documents-20261201-aaaa",
        rows,
      })
    ).json();
  expect(await send([trade("T1", 1), trade("T2", 2)])).toEqual({
    accepted: 2,
    held_back: 0,
    written: 2,
  });
  expect(await send([trade("T1", 1), trade("T2", 2), trade("T3", 3)])).toEqual({
    accepted: 3,
    held_back: 0,
    written: 1,
  });
  expect(await send([trade("T1", 1), trade("T2", 2), trade("T3", 3)])).toEqual({
    accepted: 3,
    held_back: 0,
    written: 0,
  });
});
