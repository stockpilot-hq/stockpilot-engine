import { D1_DAILY_WRITES, PART_MAX_BYTES } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { readPart, readPartAt } from "./parts";

const NOW = () => new Date("2026-11-29T06:00:00Z");
const post = (t: Awaited<ReturnType<typeof makeApp>>, body: unknown) =>
  t.signed("POST", "/api/publish/parts", body);
const batch = (parts: { part: string; body: unknown }[], extra = {}) => ({
  dataset: "facts",
  run_id: "r1",
  expected_rows: parts.length,
  parts,
  ...extra,
});

async function ctxOf(t: Awaited<ReturnType<typeof makeApp>>) {
  await t.app.request("/api/ping");
  // a minimal Ctx for the reader: only what readPart touches
  return { d1: t.db, now: NOW } as never;
}

it("writes parts and reads one back by key", async () => {
  const t = await makeApp({ now: NOW });
  const res = await post(
    t,
    batch([
      { part: "s0001", body: { a: 1 } },
      { part: "s0002", body: [2] },
    ]),
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "ok", written: 2, unchanged: 0 });
  const ctx = await ctxOf(t);
  expect(await readPartAt(ctx, "facts", "r1", "s0001")).toEqual({ a: 1 });
  expect(await readPartAt(ctx, "facts", "r1", "nope")).toBeNull();
});

it("a part with the same body writes nothing the second time", async () => {
  const t = await makeApp({ now: NOW });
  const b = batch([{ part: "all", body: { x: 1 } }]);
  await post(t, b);
  expect(await (await post(t, b)).json()).toEqual({ status: "ok", written: 0, unchanged: 1 });
  const changed = batch([{ part: "all", body: { x: 2 } }]);
  expect(await (await post(t, changed)).json()).toEqual({ status: "ok", written: 1, unchanged: 0 });
});

it("refuses a part over 200 KB, a non-shared-daily dataset, and an unsigned call", async () => {
  const t = await makeApp({ now: NOW });
  const big = batch([{ part: "all", body: "x".repeat(PART_MAX_BYTES + 1) }]);
  expect((await post(t, big)).status).toBe(400);
  expect((await post(t, batch([{ part: "all", body: 1 }], { dataset: "news_items" }))).status).toBe(
    400,
  );
  expect(
    (
      await t.app.request("/api/publish/parts", {
        method: "POST",
        body: JSON.stringify(batch([{ part: "a", body: 1 }])),
      })
    ).status,
  ).toBe(401);
});

it("reports skipped: budget, not an error, when the batch would pass 60% of the day's writes", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await t.db
    .prepare("insert or replace into write_count (day, rows, updated_at) values (?, ?, ?)")
    .bind("2026-11-29", D1_DAILY_WRITES * 0.6 - 1, "x")
    .run();
  const res = await post(
    t,
    batch([
      { part: "a", body: 1 },
      { part: "b", body: 2 },
    ]),
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "skipped", reason: "budget" });
});

it("readPart follows the pointer and a second read costs no row", async () => {
  const t = await makeApp({ now: NOW });
  await post(t, batch([{ part: "all", body: { v: 1 } }]));
  const ctx = await ctxOf(t);
  t.db.raw
    .prepare(
      "insert into pointers values ('facts','r1',null,'2026-11-29','2026-11-29',1,null,'{}')",
    )
    .run();
  expect(await readPart(ctx, "facts", "all")).toEqual({ v: 1 });
  let reads = 0;
  const prepare = t.db.prepare.bind(t.db);
  t.db.prepare = ((sql: string) => {
    reads++;
    return prepare(sql);
  }) as typeof t.db.prepare;
  expect(await readPart(ctx, "facts", "all")).toEqual({ v: 1 });
  expect(reads).toBe(0);
});
