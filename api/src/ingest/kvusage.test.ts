// The signed read of today's KV writes: the Jobs' quota guard (spec #510 story 22) asks the Worker, which holds the analytics token.
import { Hono } from "hono";
import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry } from "../../migrate/discover";
import { createApp, type Env, sign } from "../app";
import { memoryKv } from "../controls/controls";
import { KEY } from "../testkit";
import routes from "./routes";

async function setup(opts: { token?: boolean; failing?: boolean } = {}) {
  const asked: { from: string; to: string }[] = [];
  const f = async (_url: unknown, init: { body: string }) => {
    asked.push(JSON.parse(init.body).variables);
    if (opts.failing) return new Response("no", { status: 500 });
    return Response.json({
      data: {
        viewer: {
          accounts: [
            {
              kv: [
                { dimensions: { actionType: "read" }, sum: { requests: 800 } },
                { dimensions: { actionType: "write" }, sum: { requests: 412 } },
              ],
            },
          ],
        },
      },
    });
  };
  const env = {
    INGEST_HMAC_KEY: KEY,
    HEALTH_SECRET: "h".repeat(24),
    SP_ENV: "dev",
    CONTROLS: memoryKv(),
    ...(opts.token === false ? {} : { CF_ACCOUNT_ID: "acc", CF_ANALYTICS_TOKEN: "tok" }),
  } as unknown as Env;
  const reg = await loadRegistry();
  reg.areas = reg.areas.map((a) =>
    a.name === "ingest"
      ? { ...a, routes: (ctx) => new Hono().route("/", routes(ctx, f as never)) }
      : a,
  );
  const app = createApp({
    d1: new SqliteD1(),
    env,
    registry: reg,
    version: "v1",
    now: () => new Date("2026-12-07T19:00:00Z"),
  });
  const signed = async () =>
    app.request("/api/ingest/kv-usage", { headers: { "x-signature": await sign(KEY, "") } });
  return { app, asked, signed };
}

it("tells a signed Job today's KV writes, counted from 00:00 UTC", async () => {
  const t = await setup();
  const res = await t.signed();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ writes: 412 });
  expect(t.asked[0]).toEqual({
    acc: "acc",
    from: "2026-12-07T00:00:00.000Z",
    to: "2026-12-07T19:00:00.000Z",
  });
});

it("refuses an unsigned call", async () => {
  const t = await setup();
  expect((await t.app.request("/api/ingest/kv-usage")).status).toBe(401);
  expect(t.asked).toEqual([]);
});

it("answers 503 when analytics cannot be read, so the Job says the usage was unreadable", async () => {
  for (const o of [{ failing: true }, { token: false }]) {
    const res = await (await setup(o)).signed();
    expect(res.status).toBe(503);
  }
});
