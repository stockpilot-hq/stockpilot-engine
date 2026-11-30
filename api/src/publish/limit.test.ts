import { expect, test } from "vitest";
import { sign } from "../app";
import { KEY } from "../testkit";
import { items, publishApp } from "./testkit";

test("a dataset that states a larger rowsLimit takes more than 1,000 rows in a run", async () => {
  const t = await publishApp();
  expect((await t.rows("wide", "w1", items(1000))).status).toBe(200);
  expect((await t.rows("wide", "w1", items(400, 1000))).status).toBe(200);
  const done = await t.finish("wide", "w1");
  expect(done.status).toBe(200);
  expect(((await done.json()) as { published: boolean }).published).toBe(true);
});

test("a dataset without a rowsLimit still stops at 1,000 rows", async () => {
  const t = await publishApp();
  expect((await t.rows("roomy", "r1", items(1000))).status).toBe(200);
  expect((await t.rows("roomy", "r1", items(1, 1000))).status).toBe(413);
  expect((await t.rows("wide", "w2", items(1501))).status).toBe(413);
});

test("a Job reads a published dataset with a signed call; an unsigned call is refused", async () => {
  const t = await publishApp();
  await t.rows("small", "s1", items(3));
  await t.finish("small", "s1");
  expect((await t.app.request("/api/job-data/small")).status).toBe(401);
  const ok = await t.app.request("/api/job-data/small", {
    headers: { "x-signature": await sign(KEY, "") },
  });
  expect(ok.status).toBe(200);
  expect(((await ok.json()) as { rows: unknown[] }).rows).toHaveLength(3);
});

test("the lists dataset takes one run of 70 list rows and refuses a run over the 1,000-row door limit with its reason (#258)", async () => {
  const t = await publishApp();
  const row = (i: number) => ({
    id: `has_view:S${i}`,
    list: "has_view",
    symbol: `S${i}`,
    exchange: "NSE",
    position: i + 1,
    reasons_json: JSON.stringify([{ key: "has_view", en: "Buy", bn: "কিনুন" }]),
    updated_at: "2026-11-30T10:00:00+05:30",
  });
  const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => row(from + i));
  expect((await t.rows("lists", "l1", rows(0, 70))).status).toBe(200);
  const over = await t.rows("lists", "l2", rows(0, 1001));
  expect(over.status).toBe(413);
  expect(((await over.json()) as { error: string }).error).toContain("over 1000 rows");
});
