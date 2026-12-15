// Admin's Jobs card: exactly the registry's Jobs, each with the health summary it last posted; Try again dispatches run.yml.
import { AdminOverview } from "@stockpilot/contract";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { fakeGithub } from "../../../adapters/src/github";
import registry from "../../../config/jobs.json";
import { loadRegistry } from "../../migrate/discover";
import { createApp, type Env } from "../app";
import { memoryKv } from "../screenstore/store";
import { KEY, makeApp } from "../testkit";
import { writeHealth } from "./healthtable";
import { adminRoutes } from "./overview";

const NAMES = Object.keys(registry);

it("lists exactly the registry's Jobs, with the health each one posted", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/ping");
  await writeHealth({ d1: db }, "prices_nse", {
    status: "ok",
    rows: 12,
    at: "2026-12-05T08:10:00+05:30",
  });
  await writeHealth({ d1: db }, "forecast", {
    status: "red",
    rows: 0,
    at: "2026-12-05T08:20:00+05:30",
    detail: "no prices",
  });
  await writeHealth({ d1: db }, "retired_job", {
    status: "ok",
    rows: 1,
    at: "2026-12-05T08:00:00+05:30",
  });
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o.jobs.map((j) => j.job)).toEqual(NAMES);
  expect(o.jobs.find((j) => j.job === "prices_nse")).toMatchObject({
    status: "ok",
    rows: 12,
    at: "2026-12-05T08:10:00+05:30",
  });
  expect(o.jobs.find((j) => j.job === "forecast")).toMatchObject({
    status: "red",
    detail: "no prices",
  });
  expect(o.jobs.find((j) => j.job === "master")).toMatchObject({ status: "none", rows: null });
});

async function withBot() {
  const github = fakeGithub();
  const reg = await loadRegistry();
  reg.areas = reg.areas.map((a) =>
    a.name === "admin"
      ? {
          ...a,
          routes: (ctx) =>
            new Hono().route(
              "/",
              adminRoutes(ctx, () => github),
            ),
        }
      : a,
  );
  const env = {
    INGEST_HMAC_KEY: KEY,
    HEALTH_SECRET: "h".repeat(24),
    SP_ENV: "dev",
    CONTROLS: memoryKv(),
  } as unknown as Env;
  const app = createApp({ d1: new SqliteD1(), env, registry: reg, version: "v1" });
  return { app, github };
}
const retry = (app: Awaited<ReturnType<typeof withBot>>["app"], job: string) =>
  app.request(`/api/admin/jobs/${job}/retry`, { method: "POST" });

it("Try again dispatches run.yml for the Job and the card then shows it as requested", async () => {
  const { app, github } = await withBot();
  const r = await retry(app, "forecast");
  expect(r.status).toBe(200);
  expect(github.dispatched).toEqual([
    {
      repo: "stockpilot-hq/stockpilot-engine",
      workflow: "run.yml",
      ref: "main",
      inputs: { jobs: "forecast" },
    },
  ]);
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o.jobs.find((j) => j.job === "forecast")?.requested_at).not.toBeNull();
  expect(o.jobs.find((j) => j.job === "master")?.requested_at).toBeNull();
});

it("Try again refuses a Job that is not in the registry", async () => {
  const { app, github } = await withBot();
  expect((await retry(app, "retired_job")).status).toBe(404);
  expect(github.dispatched).toEqual([]);
});
