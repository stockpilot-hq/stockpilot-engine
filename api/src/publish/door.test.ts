// The publish door takes Parts and files only (ADR 0011, v3.2 #306): no row of a dataset is staged, held or carried, and
// the only other write is the dataset's run record (`pointers`).
import { expect, it } from "vitest";
import { items, publishApp } from "./testkit";

/** The table each write statement targets. */
const tables = (sql: string[]) =>
  new Set(
    sql.flatMap((s) => {
      const m = /^\s*(?:insert\s+(?:or\s+\w+\s+)?into|update|delete\s+from)\s+([a-z_]+)/i.exec(s);
      return m ? [m[1]] : [];
    }),
  );

it("a publish writes Parts and the run record, and nothing else", async () => {
  const t = await publishApp();
  await t.app.request("/api/ping"); // applies the migrations
  const before = t.sql.length;
  expect((await t.publish("roomy", "a", items(3))).status).toBe(200);
  const written = tables(t.sql.slice(before));
  expect([...written].sort()).toEqual(["parts", "pointers"]);
  const stores = (await t.db
    .prepare(
      "select name from sqlite_master where type = 'table' and name in ('dataset_rows','held_rows','runs')",
    )
    .all()) as { results: unknown[] };
  expect(stores.results).toEqual([]); // the old store is gone
});

it("the door no longer takes rows", async () => {
  const t = await publishApp();
  const res = await t.signed("/api/publish/rows", { ...t.prov("roomy", "a"), rows: items(2) });
  expect(res.status).toBe(404);
});

it("a finished run is served; its summary carries the source and the Job's own summary", async () => {
  const t = await publishApp();
  await t.publish("roomy", "a", items(2), { summary: { written: 7 } });
  const seen = (await (await t.read("roomy")).json()) as {
    run_id: string;
    summary: Record<string, unknown>;
  };
  expect(seen.run_id).toBe("a");
  expect(seen.summary).toMatchObject({ rows: 2, held_back: 0, source: "test", written: 7 });
});

it("a new run keeps the run before it and drops the Parts of older and failed runs", async () => {
  const t = await publishApp();
  await t.publish("roomy", "a", items(2));
  await t.publish("roomy", "b", items(2, 10));
  await t.parts("roomy", "failed", items(1)); // never finished
  await t.publish("roomy", "c", items(2, 20));
  const runs = (await t.db
    .prepare("select distinct run_id from parts where dataset = 'roomy' order by run_id")
    .all()) as {
    results: { run_id: string }[];
  };
  expect(runs.results.map((r) => r.run_id)).toEqual(["b", "c"]);
});
