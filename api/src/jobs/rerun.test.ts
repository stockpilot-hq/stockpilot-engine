// A hand re-run of a Job that is out of tries (#283) goes through the real door: the day's write budget still applies to it.
import { JOB_MAX_ATTEMPTS, NON_URGENT_WRITE_LIMIT } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { jobsApp } from "./testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z"); // 11:30 IST
const TODAY = "2026-11-28";

it("a rerun of a Job out of tries starts it, unless the day's write budget is spent", async () => {
  const t = await jobsApp({ now: NOW });
  const first = await t.begin({ kind: "calendar", run_id: "c1" });
  expect(first.status).toBe(200);
  await t.end("c1", "failed", "boom");
  await t.db
    .prepare("update job_runs set attempts = ?, retry_at = null where run_id = 'c1'")
    .bind(JOB_MAX_ATTEMPTS)
    .run();
  const key = (await t.db.prepare("select key from job_runs where run_id = 'c1'").first()) as {
    key: string;
  };

  // Out of tries: a plain begin is a duplicate.
  expect((await t.begin({ kind: "calendar", run_id: "c2" })).status).toBe(409);

  // The budget is spent: the rerun is refused by the write guard and nothing changes.
  const setCount = (n: number) =>
    t.db
      .prepare(
        "insert into write_count (day, rows, updated_at) values (?, ?, 'x') on conflict(day) do update set rows = excluded.rows",
      )
      .bind(TODAY, n)
      .run();
  await setCount(NON_URGENT_WRITE_LIMIT);
  const refused = await t.begin({ kind: "calendar", run_id: "c3", rerun: true });
  expect(refused.status).toBe(503);
  expect(((await refused.json()) as { error: string }).error).toMatch(/write guard/);
  expect((await t.run(key.key)).status).toBe("failed");

  // Under the line the same rerun is allowed.
  await setCount(0);
  const again = await t.begin({ kind: "calendar", run_id: "c3", rerun: true });
  expect(again.status).toBe(200);
  expect((await t.run(key.key)).status).toBe("running");
});
