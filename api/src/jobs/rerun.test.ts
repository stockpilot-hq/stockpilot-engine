// A hand re-run of a Job that is out of tries (#283) goes through the real door.
import { JOB_MAX_ATTEMPTS } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { jobsApp } from "./testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z"); // 11:30 IST

it("a rerun of a Job out of tries starts it", async () => {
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

  const again = await t.begin({ kind: "calendar", run_id: "c3", rerun: true });
  expect(again.status).toBe(200);
  expect((await t.run(key.key)).status).toBe("running");
});
