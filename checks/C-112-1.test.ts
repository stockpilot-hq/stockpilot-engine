// C-112-1: the Parts of an unfinished run are never served; the run record moves in one write.
import { expect, it } from "vitest";
import { items, publishApp } from "../api/src/publish/testkit";

it("C-112-1 an unfinished run is never served and publishing moves the run record in one statement", async () => {
  const t = await publishApp();
  await t.parts("roomy", "a", items(2));
  // Stored, not finished: nothing is served.
  const none = (await (await t.read("roomy")).json()) as { run_id: string | null; rows: unknown[] };
  expect(none.run_id).toBeNull();
  expect(none.rows).toEqual([]);

  await t.finish("roomy", "a", { rows: 2 });
  await t.parts("roomy", "b", items(3, 100)); // second run, unfinished
  const still = (await (await t.read("roomy")).json()) as {
    run_id: string;
    rows: { id: string }[];
  };
  expect(still.run_id).toBe("a");
  expect(still.rows.map((r) => r.id)).toEqual(["r0", "r1"]);

  // Finishing runs the run record's move as a single upsert inside one batch.
  const moved: string[] = [];
  const batch = t.db.batch.bind(t.db);
  t.db.batch = async (statements: { sql?: string }[]) => {
    moved.push(...statements.map((s) => String((s as unknown as { sql: string }).sql ?? "")));
    return batch(statements as never);
  };
  await t.finish("roomy", "b", { rows: 3 });
  expect(moved.filter((s) => /into pointers/.test(s))).toHaveLength(1);
  const now = (await (await t.read("roomy")).json()) as { run_id: string; rows: unknown[] };
  expect(now.run_id).toBe("b");
  expect(now.rows).toHaveLength(3);
});
