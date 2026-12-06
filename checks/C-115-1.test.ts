// C-115-1: a Job's date range must not end before it starts.
import { expect, it } from "vitest";
import { jobsApp } from "../api/src/jobs/testkit";

it("C-115-1 a range that ends before it starts is refused", async () => {
  const t = await jobsApp();
  const b = await t.begin({ kind: "indices", run_id: "x", from: "2026-11-27", to: "2026-11-20" });
  expect(b.status).toBe(400);
});
