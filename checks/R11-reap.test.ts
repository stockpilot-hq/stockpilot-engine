// R11: a Job whose Action was killed by its timeout stays 'running' for ever unless the tick fails it.
import { expect, it } from "vitest";
import { scheduleApp } from "../api/src/schedule/testkit";

const IST = (hhmm: string, day = "2026-11-26") => new Date(`${day}T${hhmm}:00+05:30`);

it("R11 a running Job past its lock time is failed by the tick and dispatched again", async () => {
  const t = await scheduleApp({ datasets: [], now: () => IST("21:00") });
  await t.press({ kind: "funds", subject: "all" });
  expect((await t.begin({ kind: "funds", subject: "all", run_id: "r1" })).status).toBe(200);
  expect((await t.tick(IST("22:30"))).reaped).toEqual([]);
  const r = await t.tick(IST("23:01"));
  expect(r.reaped).toEqual(["funds|all|2026-11-26"]);
  expect(r.retried).toEqual(["funds|all|2026-11-26"]);
  expect(t.github.dispatched).toHaveLength(2);
  // The lock is free: the new run can begin.
  expect((await t.begin({ kind: "funds", subject: "all", run_id: "r2" })).status).toBe(200);
});
