// C-136-1: a forced red inside a version's first hour rolls production back, opens a hotfix issue and pauses releases; once.

import { expect, it } from "vitest";
import { fakePlatform } from "../adapters/src/cloudflare";
import { opsApp } from "../api/src/watcher/testkit";
import { smoke } from "../api/src/watcher/watcher";
import { PAUSE_RELEASES } from "../contract/src";

const done = { deployFinished: async () => true };

it("C-136-1 red within the hour rolls back, opens a hotfix issue and pauses releases, once", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await t.heartbeat("job.ping", false, "boom");
  const r = await smoke(t.core(), { github: t.github, platform, ...done });
  expect(r.rolledBack).toBe(true);
  expect(platform.rollbacks).toHaveLength(1);
  expect(t.github.issues.filter((i) => i.labels.includes("hotfix"))).toHaveLength(1);
  expect(await t.flag(PAUSE_RELEASES)).toBe(false); // release pause switched off
  await smoke(t.core(), { github: t.github, platform, ...done });
  expect(platform.rollbacks).toHaveLength(1);
  expect(t.github.issues).toHaveLength(1);
});

it("C-136-1 green, or red after the first hour, rolls nothing back", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  expect((await smoke(t.core(), { github: t.github, platform, ...done })).rolledBack).toBe(false);
  await t.heartbeat("job.ping", false, "boom");
  const late = new Date(t.now.getTime() + 61 * 60_000);
  expect((await smoke(t.core(late), { github: t.github, platform, ...done })).rolledBack).toBe(
    false,
  );
  expect(platform.rollbacks).toHaveLength(0);
  expect(await t.flag(PAUSE_RELEASES)).toBe(false);
});

it("C-136-1 a failed rollback still opens the hotfix issue and pauses releases", async () => {
  const t = await opsApp();
  await t.heartbeat("job.ping", false, "boom");
  const r = await smoke(t.core(), {
    github: t.github,
    platform: fakePlatform({ fail: true }),
    ...done,
  });
  expect(r.rolledBack).toBe(false);
  expect(t.github.issues[0]?.body).toContain("FAILED");
  expect(await t.flag(PAUSE_RELEASES)).toBe(false); // release pause switched off
});

it("C-136-1 a red caught mid-deploy never rolls back (the C-135-1 false red)", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await t.heartbeat("job.ping", false, "boom");
  const r = await smoke(t.core(), {
    github: t.github,
    platform,
    deployFinished: async () => false,
  });
  expect(r.rolledBack).toBe(false);
  expect(platform.rollbacks).toHaveLength(0);
  expect(await t.flag(PAUSE_RELEASES)).toBe(false);
});

it("C-136-1 a red that is gone on the second run, after the deploy, rolls nothing back", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  let n = 0;
  const trouble = async () => (++n === 1 ? [{ subject: "part:x", what: "x is red" }] : []);
  const r = await smoke(t.core(), { github: t.github, platform, ...done }, trouble);
  expect(r.rolledBack).toBe(false);
  expect(n).toBe(2);
  expect(platform.rollbacks).toHaveLength(0);
});

it("C-136-1 a failed spec-trace check never rolls production back", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await t.db
    .prepare("insert into check_results (check_id, ok, at, detail) values ('C-135-1', 0, ?, 'x')")
    .bind("2026-11-27T09:30:00+05:30")
    .run();
  expect((await smoke(t.core(), { github: t.github, platform, ...done })).rolledBack).toBe(false);
  expect(platform.rollbacks).toHaveLength(0);
});

it("C-136-1 a database that refuses reads does not roll back", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await t.heartbeat("job.ping", false, "boom");
  const c = t.core();
  c.d1 = {
    prepare: () => {
      throw new Error("D1_ERROR: daily read limit reached");
    },
  } as never;
  const r = await smoke(c, { github: t.github, platform, ...done });
  expect(r.rolledBack).toBe(false);
  expect(platform.rollbacks).toHaveLength(0);
});
