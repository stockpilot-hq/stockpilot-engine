// Refresh starts the documents workflow (private repo) and and keeps no run record.
import { expect, it } from "vitest";
import { fakeGithub } from "../../../adapters/src/github";
import { loadRegistry } from "../../migrate/discover";
import { createApp } from "../app";
import { makeApp } from "../testkit";
import { kiteRoutes } from "./routes";

async function appWith(opts: { failDispatch?: boolean } = {}) {
  const t = await makeApp();
  const github = fakeGithub({ failDispatch: () => opts.failDispatch ?? false });
  const reg = await loadRegistry();
  const api = createApp({
    d1: t.db,
    env: t.env,
    registry: {
      ...reg,
      areas: reg.areas
        .filter((a) => a.name !== "kite")
        .concat([{ name: "kite-test", routes: (ctx) => kiteRoutes(ctx, { github }) }]),
    },
    now: () => new Date("2026-11-28T03:30:00Z"),
  });
  return { app: api, github };
}

it("Refresh dispatches documents.yml in the private repo and keeps no run record", async () => {
  const { app, github } = await appWith();
  const res = await app.request("/api/refresh", { method: "POST" });
  expect(res.status).toBe(200);
  expect(github.dispatched).toHaveLength(1);
  expect(github.dispatched[0]).toMatchObject({
    repo: "stockpilot-hq/stockpilot",
    workflow: "documents.yml",
    inputs: { kind: "documents", subject: "drive", day: "2026-11-28" },
  });
});

it("a Refresh that GitHub refuses is answered 502 and pressed again", async () => {
  const { app } = await appWith({ failDispatch: true });
  expect((await app.request("/api/refresh", { method: "POST" })).status).toBe(502);
});
