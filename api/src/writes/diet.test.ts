// R23 write diet: unchanged rows are not written again. (A published run writes Parts only: api/src/publish/door.test.ts.)
import { expect, it } from "vitest";
import { storeHistory } from "../stocks/stocks";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z"); // 11:30 IST
const _TODAY = "2026-11-28";

const day = (i: number) => `2026-11-${String(i).padStart(2, "0")}`;
const bar = (i: number, close = 100 + i) => ({
  date: day(i),
  open: close - 1,
  high: close + 1,
  low: close - 2,
  close,
  prev_close: close - 1,
  volume: 10,
});

it("history writes only new or corrected days: a re-sent week costs nothing", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const post = async (rows: ReturnType<typeof bar>[]) =>
    (await (
      await t.signed("POST", "/api/stocks/history", { symbol: "AAA", exchange: "NSE", rows })
    ).json()) as { stored: number; written: number };
  const week = [20, 21, 22, 23, 24].map((i) => bar(i));
  expect(await post(week)).toEqual({ stored: 5, written: 5 });
  // the daily run sends the last 5 days again, with one new day
  expect(await post([...week.slice(1), bar(25)])).toEqual({ stored: 5, written: 1 });
  // the same again: nothing at all
  expect(await post([...week.slice(1), bar(25)])).toEqual({ stored: 5, written: 0 });
  // a corrected day is written, and stored
  expect(await post([bar(22, 555)])).toEqual({ stored: 1, written: 1 });
  const row = t.db.raw
    .prepare("select close from stock_history where symbol = 'AAA' and date = ?")
    .get(day(22)) as { close: number };
  expect(row.close).toBe(555);
  expect(
    (t.db.raw.prepare("select count(*) as n from stock_history").get() as { n: number }).n,
  ).toBe(6);
});

it("storeHistory reports rows written for a null-valued day too (null is not a change)", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const d = { ...bar(3), open: null, high: null, low: null, volume: null };
  expect(await storeHistory(t.db, { symbol: "N", exchange: "NSE", rows: [d] })).toEqual({
    received: 1,
    written: 1,
  });
  expect(await storeHistory(t.db, { symbol: "N", exchange: "NSE", rows: [d] })).toEqual({
    received: 1,
    written: 0,
  });
});
