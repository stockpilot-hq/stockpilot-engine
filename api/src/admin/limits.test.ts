// Admin's Limits card: Cloudflare analytics read when Admin opens, kept 10 minutes in Worker memory, never written to D1 or KV.
import { AdminLimits } from "@stockpilot/contract";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry } from "../../migrate/discover";
import { createApp, type Env } from "../app";
import { type KvNamespace, memoryKv } from "../screenstore/store";
import { KEY } from "../testkit";
import { writeHealth } from "./healthtable";
import { adminRoutes } from "./overview";

async function setup(opts: { token?: boolean; failing?: boolean } = {}) {
  const clock = { at: new Date("2026-12-07T10:30:00Z") };
  const reads = { n: 0 };
  const f = async () => {
    reads.n++;
    if (opts.failing) return new Response("no", { status: 500 });
    return Response.json({
      data: {
        viewer: {
          accounts: [
            {
              d1: [{ sum: { rowsRead: 1500, rowsWritten: 30 } }],
              kv: [
                { dimensions: { actionType: "read" }, sum: { requests: 800 } },
                { dimensions: { actionType: "write" }, sum: { requests: 120 } },
              ],
            },
          ],
        },
      },
    });
  };
  const inner = memoryKv();
  const kvWrites = { n: 0 };
  const kv: KvNamespace = {
    get: (k) => inner.get(k),
    put: (k, v, o) => {
      kvWrites.n++;
      return inner.put(k, v, o);
    },
  };
  const env = {
    INGEST_HMAC_KEY: KEY,
    HEALTH_SECRET: "h".repeat(24),
    SP_ENV: "dev",
    CONTROLS: kv,
    ...(opts.token === false ? {} : { CF_ACCOUNT_ID: "acc", CF_ANALYTICS_TOKEN: "tok" }),
  } as unknown as Env;
  const reg = await loadRegistry();
  reg.areas = reg.areas.map((a) =>
    a.name === "admin"
      ? {
          ...a,
          routes: (ctx) =>
            new Hono().route(
              "/",
              adminRoutes(ctx, () => undefined, f as never),
            ),
        }
      : a,
  );
  const d1 = new SqliteD1();
  const app = createApp({ d1, env, registry: reg, version: "v1", now: () => clock.at });
  const open = async () => AdminLimits.parse(await (await app.request("/api/admin/limits")).json());
  return { app, env, d1, clock, reads, kvWrites, open };
}

it("shows KV and D1 use, the time to the daily reset and today's model calls", async () => {
  const { d1, app, open } = await setup();
  await app.request("/api/ping");
  await d1.exec(
    "insert into kv_writes (day, kind, n) values ('2026-12-07', 'shard', 90), ('2026-12-07', 'pointer', 3), ('2026-12-06', 'shard', 700)",
  );
  const today = "2026-12-07T08:10:00+05:30";
  await writeHealth({ d1 }, "model_read", { status: "ok", rows: 40, at: today });
  await writeHealth({ d1 }, "news_tag", { status: "ok", rows: 25, at: today });
  await writeHealth({ d1 }, "analyse", { status: "ok", rows: 9, at: "2026-12-06T08:10:00+05:30" });
  await writeHealth({ d1 }, "forecast", { status: "ok", rows: 700, at: today });
  const l = await open();
  expect(l).toMatchObject({
    available: true,
    kv_reads: { used: 800, limit: 100_000 },
    kv_writes: { used: 93, limit: 1_000 },
    kv_writes_by_kind: [
      { kind: "shard", used: 90 },
      { kind: "pointer", used: 3 },
    ],
    d1_rows_read: { used: 1500, limit: 5_000_000 },
    d1_rows_written: { used: 30, limit: 100_000 },
    resets_in_minutes: 810,
    model_calls: 65,
  });
});

it("opening Admin twice within 10 minutes makes one analytics read and writes nothing", async () => {
  const { clock, reads, kvWrites, open } = await setup();
  await open();
  clock.at = new Date("2026-12-07T10:39:00Z");
  const again = await open();
  expect(reads.n).toBe(1);
  expect(kvWrites.n).toBe(0);
  expect(again.resets_in_minutes).toBe(801);
  clock.at = new Date("2026-12-07T10:41:00Z");
  await open();
  expect(reads.n).toBe(2);
});

it("says unavailable, and asks again next time, when analytics cannot be read; the door's count still shows", async () => {
  const { reads, open } = await setup({ failing: true });
  const l = await open();
  expect(l.available).toBe(false);
  expect(l.kv_writes).toEqual({ used: 0, limit: 1_000 });
  await open();
  expect(reads.n).toBe(2);
  const none = await setup({ token: false });
  expect((await none.open()).available).toBe(false);
  expect(none.reads.n).toBe(0);
});
