import { expect, test } from "vitest";
import { sign } from "../app";
import { KEY } from "../testkit";
import { items, publishApp } from "./testkit";

test("a Job reads a published dataset with a signed call; an unsigned call is refused", async () => {
  const t = await publishApp();
  await t.publish("small", "s1", items(3));
  expect((await t.app.request("/api/job-data/small")).status).toBe(401);
  const ok = await t.app.request("/api/job-data/small", {
    headers: { "x-signature": await sign(KEY, "") },
  });
  expect(ok.status).toBe(200);
  expect(((await ok.json()) as { rows: unknown[] }).rows).toHaveLength(3);
});

test("the lists dataset takes one run of 70 list rows as Parts", async () => {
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
  const rows = Array.from({ length: 70 }, (_, i) => row(i));
  expect((await t.publish("lists", "l1", rows)).status).toBe(422); // no top 10 in it: the run check says so
  const top = Array.from({ length: 10 }, (_, i) => ({
    ...row(i),
    id: `top10:S${i}`,
    list: "top10",
  }));
  expect((await t.publish("lists", "l2", [...rows, ...top])).status).toBe(200);
});
