// A red smoke check in the deploy step rolls back and pauses (story 16): the workflow tells the App, which reuses
// the watcher's rollback. Local database and fake platform only.

import { PAUSE_RELEASES } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { fakePlatform } from "../../../adapters/src/cloudflare";
import { isReleasePaused, memoryKv, readPauseLog } from "../controls/controls";
import { makeApp } from "../testkit";
import { opsApp } from "./testkit";
import { rollBack } from "./watcher";

it("a red deploy smoke rolls back, opens one hotfix issue and pauses releases, once", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  const a = await rollBack(
    t.core(),
    { github: t.github, platform },
    "smoke: status did not answer",
  );
  expect(a.rolledBack).toBe(true);
  expect(platform.rollbacks).toHaveLength(1);
  expect(t.github.issues.filter((i) => i.labels.includes("hotfix"))).toHaveLength(1);
  expect(await t.flag(PAUSE_RELEASES)).toBe(true);
  await rollBack(t.core(), { github: t.github, platform }, "again");
  expect(platform.rollbacks).toHaveLength(1);
  expect(t.github.issues).toHaveLength(1);
});

it("the pause holds even when the database refuses", async () => {
  const kv = memoryKv();
  const t = await makeApp({ env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  t.db.prepare = (() => {
    throw new Error("D1_ERROR: daily read limit reached");
  }) as never;
  const r = await rollBack(
    { d1: t.db, env: { CONTROLS: kv }, now: () => new Date(), version: "v1" } as never,
    { github: { openIssue: async () => 1 } as never, platform: fakePlatform() },
    "red",
  );
  expect(r.rolledBack).toBe(true);
  expect(await isReleasePaused({ d1: t.db, env: { CONTROLS: kv } } as never)).toBe(true);
});

it("POST /api/deploy/red needs the ingest key and pauses releases", async () => {
  const kv = memoryKv();
  const t = await makeApp({ env: { CONTROLS: kv } as never });
  const bad = await t.app.request("/api/deploy/red", { method: "POST", body: "{}" });
  expect(bad.status).toBe(401);
  const res = await t.signed("POST", "/api/deploy/red", { detail: "smoke red" });
  expect(res.status).toBe(200);
  expect(await isReleasePaused({ d1: t.db, env: { CONTROLS: kv } } as never)).toBe(true);
});

it("while the database refuses, a second red neither rolls back nor opens a second issue", async () => {
  const kv = memoryKv();
  const t = await makeApp({ env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  t.db.prepare = (() => {
    throw new Error("D1_ERROR: daily read limit reached");
  }) as never;
  const platform = fakePlatform();
  const issues: string[] = [];
  const github = {
    openIssue: async (i: { title: string }) => issues.push(i.title),
  } as never;
  const c = { d1: t.db, env: { CONTROLS: kv }, now: () => new Date(), version: "v1" } as never;
  const a = await rollBack(c, { github, platform }, "red");
  const b = await rollBack(c, { github, platform }, "red again");
  expect(a.rolledBack).toBe(true);
  expect(b.rolledBack).toBe(false);
  expect(platform.rollbacks).toHaveLength(1);
  expect(issues).toHaveLength(1);
});

it("the rollback's pause is on the pause log as the watcher", async () => {
  const kv = memoryKv();
  const t = await makeApp({ env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  await rollBack(
    { d1: t.db, env: { CONTROLS: kv }, now: () => new Date(), version: "v1" } as never,
    { github: { openIssue: async () => 1 } as never, platform: fakePlatform() },
    "red",
  );
  const [entry] = await readPauseLog({ env: { CONTROLS: kv } } as never);
  expect(entry).toMatchObject({ paused: true, actor: "watcher" });
  expect(entry?.reason).toContain("rolled back");
});
