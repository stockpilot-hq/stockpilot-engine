// R23 write diet: unchanged rows are not written again.
import { expect, it } from "vitest";
import { items, publishApp } from "../publish/testkit";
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

it("publishing: a run identical to the served one writes no rows and keeps serving the same ones", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(5));
  await t.finish("small", "s1");
  const staged = (id: string) =>
    (
      t.db.raw
        .prepare("select count(*) as n from dataset_rows where dataset='small' and run_id=?")
        .get(id) as { n: number }
    ).n;
  expect(staged("s1")).toBe(5);

  expect((await t.rows("small", "s2", items(5))).status).toBe(200);
  expect(staged("s2")).toBe(0);
  const done = await t.finish("small", "s2", { summary: {} });
  expect(done.status).toBe(200);
  const served = (await (await t.read("small")).json()) as {
    rows: { id: string }[];
    run_id: string;
  };
  expect(served.rows).toHaveLength(5);
  expect(served.run_id).toBe("s1");
  const p = t.db.raw
    .prepare("select run_id, rows, summary from pointers where dataset='small'")
    .get() as {
    run_id: string;
    rows: number;
    summary: string;
  };
  expect(p.run_id).toBe("s1");
  expect(p.rows).toBe(5);
  expect(JSON.parse(p.summary).carried).toBe("s2");
});

it("publishing: one changed row writes that row and carries the rest; the new run is whole", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(5));
  await t.finish("small", "s1");
  const next = items(5);
  next[2] = { id: "r2", n: 99 };
  await t.rows("small", "s2", next);
  const staged = (
    t.db.raw
      .prepare("select count(*) as n from dataset_rows where dataset='small' and run_id='s2'")
      .get() as { n: number }
  ).n;
  expect(staged).toBe(1);
  expect((await t.finish("small", "s2")).status).toBe(200);
  const served = (await (await t.read("small")).json()) as {
    rows: { id: string; n: number }[];
    run_id: string;
  };
  expect(served.run_id).toBe("s2");
  expect(served.rows.map((r) => r.n)).toEqual([0, 1, 99, 3, 4]);
});

it("publishing: a shorter run does not carry the rows it dropped, and rows sent in two calls are carried whole", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(5));
  await t.finish("small", "s1");
  await t.rows("small", "s2", items(3));
  expect((await t.finish("small", "s2")).status).toBe(200);
  let served = (await (await t.read("small")).json()) as { rows: { n: number }[] };
  expect(served.rows.map((r) => r.n)).toEqual([0, 1, 2]);

  await t.rows("small", "s3", items(2));
  await t.rows("small", "s3", [{ id: "x", n: 7 }, ...items(1, 3).slice(0, 0)]);
  expect((await t.finish("small", "s3")).status).toBe(200);
  served = (await (await t.read("small")).json()) as { rows: { n: number }[] };
  expect(served.rows.map((r) => r.n)).toEqual([0, 1, 7]);
});

it("publishing: a run sent while another run was served is not carried onto the wrong rows", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(4));
  await t.finish("small", "s1");
  await t.rows("small", "a", items(4)); // identical to s1: staged nothing, base s1
  await t.rows(
    "small",
    "b",
    items(4).map((r) => ({ ...r, n: r.n + 1 })),
  );
  expect((await t.finish("small", "b")).status).toBe(200); // b now served
  const done = await t.finish("small", "a");
  expect(done.status).toBe(422);
  const served = (await (await t.read("small")).json()) as { rows: { n: number }[] };
  expect(served.rows.map((r) => r.n)).toEqual([1, 2, 3, 4]);
});
