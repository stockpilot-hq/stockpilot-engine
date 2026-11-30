import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { fakeGithub } from "../../../adapters/src/github";
import { loadRegistry } from "../../migrate/discover";
import { createApp } from "../app";
import { memoryKv } from "../controls/controls";
import { KEY, makeApp } from "../testkit";
import { adminRoutes } from "./routes";

it("layout carries panes per screen and flags can be switched by a person", async () => {
  const { app } = await makeApp();
  const body = {
    rail: ["today"],
    hidden: [],
    panes: { today: { order: ["b", "a"], hidden: ["c"] } },
  };
  const h = { "content-type": "application/json" };
  expect(
    (
      await app.request("/api/admin/layout", {
        method: "PUT",
        body: JSON.stringify(body),
        headers: h,
      })
    ).status,
  ).toBe(200);
  expect(((await (await app.request("/api/layout")).json()) as { layout: unknown }).layout).toEqual(
    body,
  );
  await app.request("/api/admin/flags", {
    method: "PUT",
    body: JSON.stringify({ key: "x", enabled: true }),
    headers: h,
  });
  const s = (await (await app.request("/api/admin/state")).json()) as {
    flags: Record<string, boolean>;
    layout: unknown;
  };
  expect(s.flags.x).toBe(true);
  expect(s.layout).toEqual(body);
});

it("Move: the owner's button dispatches the move workflow for a known target and nothing else", async () => {
  const github = fakeGithub();
  const registry = await loadRegistry();
  registry.areas = registry.areas.map((a) =>
    a.name === "adminctl" ? { ...a, routes: (ctx) => adminRoutes(ctx, { github }) } : a,
  );
  const env = { INGEST_HMAC_KEY: KEY, HEALTH_SECRET: "h".repeat(24), SP_ENV: "dev" } as never;
  const app = createApp({ d1: new SqliteD1(), env, registry, version: "v1" });
  const press = (target: unknown) =>
    app.request("/api/admin/move", {
      method: "POST",
      body: JSON.stringify({ target }),
      headers: { "content-type": "application/json" },
    });
  expect((await press("elsewhere")).status).toBe(400);
  expect((await press(undefined)).status).toBe(400);
  expect(github.dispatched).toEqual([]);
  const dry = await press("preview");
  expect(await dry.json()).toEqual({ target: "preview", dry_run: true });
  expect((await press("account1")).status).toBe(200);
  expect(github.dispatched.map((d) => [d.workflow, d.ref, d.inputs.target])).toEqual([
    ["move.yml", "main", "preview"],
    ["move.yml", "main", "account1"],
  ]);
});

it("Move: without the dispatcher's bot key the button says so", async () => {
  const { app } = await makeApp();
  const res = await app.request("/api/admin/move", {
    method: "POST",
    body: JSON.stringify({ target: "account2" }),
    headers: { "content-type": "application/json" },
  });
  expect(res.status).toBe(503);
});

it.skip("Admin state returns the last pause changes, newest first, and a pause_releases flag write is logged too", async () => {
  const { app } = await makeApp({ env: { CONTROLS: memoryKv() } as never });
  const h = { "content-type": "application/json" };
  const put = (path: string, body: unknown) =>
    app.request(path, { method: "PUT", body: JSON.stringify(body), headers: h });
  await put("/api/admin/release-pause", { paused: true });
  await put("/api/admin/flags", { key: "pause_releases", enabled: false });
  const s = (await (await app.request("/api/admin/state")).json()) as {
    pause_log: { paused: boolean; actor: string; reason: string }[];
  };
  expect(s.pause_log.map((e) => e.paused)).toEqual([false, true]);
  expect(s.pause_log[0]?.reason).toBeTruthy();
});
