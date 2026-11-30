// C-138-1: migrations run through one plain forward-only runner: pending steps in name order, each once.
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../adapters/src/core";
import { applyPending } from "../api/migrate/run";

const tables = async (db: SqliteD1) =>
  (
    (
      await db
        .prepare("select name from sqlite_master where type = 'table' and name in ('a','b')")
        .all()
    ).results as { name: string }[]
  ).map((r) => r.name);

describe("C-138-1 plain forward-only migrations", () => {
  it("applies pending steps in name order, once each", async () => {
    const db = new SqliteD1();
    const steps = [
      {
        name: "20260101000100_b.sql",
        sql: "create table b (x text); insert into b values ('from b');",
      },
      { name: "20260101000000_a.sql", sql: "create table a (x text);" },
    ];
    expect(await applyPending(db, steps)).toEqual(["20260101000000_a.sql", "20260101000100_b.sql"]);
    expect(await applyPending(db, steps)).toEqual([]);
    expect((await tables(db)).sort()).toEqual(["a", "b"]);
  });
  it("runs a step that drops a table: no expand step, no contract step, no backup", async () => {
    const db = new SqliteD1();
    await applyPending(db, [
      { name: "20260101000000_a.sql", sql: "create table a (x text);" },
      { name: "20260102000000_drop_a.sql", sql: "drop table a;" },
    ]);
    expect(await tables(db)).toEqual([]);
  });
  it("leaves nothing of a step that fails, and runs nothing after it", async () => {
    const db = new SqliteD1();
    await expect(
      applyPending(db, [
        { name: "20260101000000_a.sql", sql: "create table a (x text);" },
        {
          name: "20260101000100_bad.sql",
          sql: "create table b (x text); insert into nope values (1);",
        },
        { name: "20260101000200_c.sql", sql: "create table c (x text);" },
      ]),
    ).rejects.toThrow();
    expect(await tables(db)).toEqual(["a"]);
  });
});
