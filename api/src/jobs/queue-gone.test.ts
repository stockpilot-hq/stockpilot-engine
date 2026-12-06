// v4.1 #451: Jobs start by workflow dispatch and tell Admin through the controls store. No database table holds a run queue,
// a lock, a Part or its pointer, or the old price copy no route reads.
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

it("the run queue, its locks, the Parts and their pointers are not tables any more", async () => {
  const t = await makeApp();
  await t.app.request("/api/ping"); // applies every migration
  const rows = (await t.db.prepare("select name from sqlite_master where type = 'table'").all())
    .results as { name: string }[];
  const have = rows.map((r) => r.name);
  for (const gone of ["job_runs", "job_locks", "model_usage", "parts", "pointers", "stock_history"])
    expect(have, gone).not.toContain(gone);
  expect(have).toContain("model_cache");
});
