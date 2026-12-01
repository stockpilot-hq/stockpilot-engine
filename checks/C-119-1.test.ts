// C-119-1: a pane answer is served from the edge cache until its dataset's run record moves.
import { expect, it } from "vitest";
import { items, publishApp } from "../api/src/publish/testkit";

const partReads = (sql: string[]) => sql.filter((s) => /from parts/.test(s)).length;

it("C-119-1 the answer is built once per run and rebuilt only when the run record moves", async () => {
  const t = await publishApp();
  await t.publish("roomy", "a", items(3));
  await t.read("roomy"); // warms boot and builds the answer
  const before = partReads(t.sql);
  const again = await t.read("roomy");
  expect(((await again.json()) as { rows: unknown[] }).rows).toHaveLength(3);
  await t.read("roomy");
  expect(partReads(t.sql)).toBe(before); // served from the cache: no Part read

  await t.publish("roomy", "b", items(4, 50));
  const moved = (await (await t.read("roomy")).json()) as { run_id: string; rows: unknown[] };
  expect(moved.run_id).toBe("b");
  expect(moved.rows).toHaveLength(4);
  expect(partReads(t.sql)).toBeGreaterThan(before);
});
