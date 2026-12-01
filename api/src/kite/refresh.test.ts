// Refresh starts the documents Job whenever a signed-in person asks; no switch gates it (#244).
import { expect, it } from "vitest";
import { fakeGithub } from "../../../adapters/src/github";
import { loadRegistry } from "../../migrate/discover";
import { createApp } from "../app";
import { makeApp } from "../testkit";
import { kiteRoutes } from "./routes";

it("with no DOCUMENTS_LIVE in the environment, refresh returns 200 and dispatches", async () => {
  const t = await makeApp();
  expect(t.env).not.toHaveProperty("DOCUMENTS_LIVE");
  const github = fakeGithub();
  const reg = await loadRegistry();
  const app = createApp({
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
  expect((await app.request("/api/refresh", { method: "POST" })).status).toBe(200);
  expect(github.dispatched).toHaveLength(1);
});
