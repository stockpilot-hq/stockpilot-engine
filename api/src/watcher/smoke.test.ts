// The post-deploy smoke judges the live version only: a part's state left over from before it went live never counts
// against it (the false rollback of the spec 194 release: a failed check_runner beat and a retired duty's old beat).
import { PAUSE_RELEASES } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { fakePlatform } from "../../../adapters/src/cloudflare";
import { opsApp } from "./testkit";
import { smoke } from "./watcher";

const done = { deployFinished: async () => true };

type Beat = {
  part: string;
  version: string;
  at: string;
  ok: boolean;
  error: string | null;
  next: string | null;
};
async function beat(t: Awaited<ReturnType<typeof opsApp>>, b: Beat) {
  await t.db
    .prepare(
      "insert into heartbeats (part, version, at, ok, error, next_expected_by, last_success) values (?, ?, ?, ?, ?, ?, null)",
    )
    .bind(b.part, b.version, b.at, b.ok ? 1 : 0, b.error, b.next)
    .run();
}
// The testkit's clock is 2026-11-27 09:30 IST and version v1 is first seen then.
const before = "2026-11-26T10:00:00+05:30";

it("a failed check_runner beat stored by an earlier version does not roll the release back", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await beat(t, {
    part: "check_runner",
    version: "v0",
    at: before,
    ok: false,
    error: "C-135-1",
    next: "2026-11-29T10:00:00+05:30",
  });
  const r = await smoke(t.core(), { github: t.github, platform, ...done });
  expect(r.rolledBack).toBe(false);
  expect(platform.rollbacks).toHaveLength(0);
  expect(await t.flag(PAUSE_RELEASES)).toBe(false);
});

it("duty.scheduler, retired in S1 and never beaten since, does not count however overdue", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await beat(t, {
    part: "duty.scheduler",
    version: "v0",
    at: before,
    ok: true,
    error: null,
    next: "2026-11-26T11:00:00+05:30",
  });
  const r = await smoke(t.core(), { github: t.github, platform, ...done });
  expect(r.rolledBack).toBe(false);
  expect(platform.rollbacks).toHaveLength(0);
});

it("a part that beats red on the live version still rolls back", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await beat(t, {
    part: "check_runner",
    version: "v1",
    at: "2026-11-27T09:40:00+05:30",
    ok: false,
    error: "x",
    next: null,
  });
  const later = new Date(t.now.getTime() + 20 * 60_000);
  const r = await smoke(t.core(later), { github: t.github, platform, ...done });
  expect(r.rolledBack).toBe(true);
});

it("a part that was due after the deploy and has not beaten still counts as red", async () => {
  const t = await opsApp();
  const platform = fakePlatform();
  await beat(t, {
    part: "duty.quotes",
    version: "v0",
    at: before,
    ok: true,
    error: null,
    next: "2026-11-27T09:45:00+05:30",
  });
  const later = new Date(t.now.getTime() + 30 * 60_000);
  const r = await smoke(t.core(later), { github: t.github, platform, ...done });
  expect(r.rolledBack).toBe(true);
});
