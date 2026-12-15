import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { pruneHealth, readHealth, writeHealth } from "./healthtable";

it("a Job's health is one database row per run, and the newest reads back", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/ping");
  await writeHealth({ d1: db }, "news", { status: "ok", rows: 3, at: "2026-12-04T07:00:00+05:30" });
  await writeHealth({ d1: db }, "news", {
    status: "skipped",
    rows: 0,
    at: "2026-12-05T07:00:00+05:30",
    detail: "budget",
  });
  expect(await readHealth({ d1: db }, "news")).toEqual({
    status: "skipped",
    rows: 0,
    at: "2026-12-05T07:00:00+05:30",
    detail: "budget",
  });
  expect(await readHealth({ d1: db }, "other")).toBeNull();
  const n = await db.prepare("select count(*) as n from run_health where kind = 'job'").first();
  expect((n as { n: number }).n).toBe(2);
});

it("kinds are separate: a source row does not answer for a Job of the same name", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/ping");
  await writeHealth(
    { d1: db },
    "bse",
    { status: "red", rows: 0, at: "2026-12-05T07:00:00+05:30" },
    "source",
  );
  expect(await readHealth({ d1: db }, "bse")).toBeNull();
  expect((await readHealth({ d1: db }, "bse", "source"))?.status).toBe("red");
});

it("pruning removes rows older than 30 days and keeps the rest, the last 7 days always", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/ping");
  for (const [name, at] of [
    ["old", "2026-11-10T07:00:00+05:30"],
    ["month", "2026-11-16T07:00:00+05:30"],
    ["week", "2026-12-09T07:00:00+05:30"],
    ["today", "2026-12-15T07:00:00+05:30"],
  ] as const)
    await writeHealth({ d1: db }, name, { status: "ok", rows: 1, at });
  await pruneHealth({ d1: db }, "2026-12-15T07:40:00+05:30");
  const left = (await db.prepare("select name from run_health order by name").all()).results as {
    name: string;
  }[];
  expect(left.map((r) => r.name)).toEqual(["month", "today", "week"]);
});

it("a Job's report through the signed route writes one row and no KV key, and Admin shows it", async () => {
  const puts: string[] = [];
  const kv = {
    get: async () => null,
    put: async (k: string) => void puts.push(k),
  };
  const { app, db, signed } = await makeApp({ env: { CONTROLS: kv, SCREENS: kv } as never });
  const r = await signed("POST", "/api/health/job", { job: "prices_nse", outcome: "ok", rows: 7 });
  expect(r.status).toBe(200);
  expect(puts).toEqual([]);
  const n = await db.prepare("select count(*) as n from run_health").first();
  expect((n as { n: number }).n).toBe(1);
  const o = (await (await app.request("/api/admin")).json()) as {
    jobs: { job: string; status: string; rows: number }[];
  };
  expect(o.jobs.find((j) => j.job === "prices_nse")).toMatchObject({ status: "ok", rows: 7 });
});

it("a morning Job's report prunes rows older than 30 days", async () => {
  const { app, db, signed } = await makeApp({ now: () => new Date("2026-12-15T02:10:00Z") });
  await app.request("/api/ping");
  await writeHealth({ d1: db }, "forecast", {
    status: "ok",
    rows: 1,
    at: "2026-11-01T07:00:00+05:30",
  });
  await signed("POST", "/api/health/job", { job: "prices_nse", outcome: "ok", rows: 1 });
  expect(await readHealth({ d1: db }, "forecast")).toBeNull();
  expect((await readHealth({ d1: db }, "prices_nse"))?.status).toBe("ok");
});
