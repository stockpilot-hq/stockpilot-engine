// The App's boot work on the local stack (an in-memory SQLite stands in for D1): a failed boot is logged with its
// cause and retried, and pending migrations apply once the database answers.
import { expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { memoryKv } from "./controls/controls";
import { makeApp } from "./testkit";

const NOW = () => new Date("2026-11-29T06:00:00Z");

/** Every database call throws until the returned function is called. */
function refuse(db: SqliteD1) {
  const { prepare, exec, batch } = db;
  const trip = () => {
    throw new Error("D1_ERROR: database unavailable");
  };
  db.exec = trip as never;
  db.batch = trip as never;
  db.prepare = trip as never;
  return () => {
    db.prepare = prepare;
    db.exec = exec;
    db.batch = batch;
  };
}

it("a boot error is logged with its cause and the request is told the app is updating", async () => {
  const db = new SqliteD1();
  const t = await makeApp({ now: NOW, db });
  const log: unknown[][] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void log.push(a);
  let status = 0;
  try {
    db.exec = (() => {
      throw new Error("boom: disk gone");
    }) as never;
    status = (await t.app.request("/api/ping")).status;
  } finally {
    console.error = orig;
  }
  expect(status).toBe(503);
  expect(JSON.stringify(log)).toContain("boom: disk gone");
});

it("pending migrations still apply once the database is up", async () => {
  const db = new SqliteD1();
  const restore = refuse(db);
  const t = await makeApp({ now: NOW, db, env: { CONTROLS: memoryKv() } as never });
  restore();
  expect((await t.app.request("/api/market/indices")).status).toBe(200);
  const row = (await db.prepare("select count(*) as n from d1_migrations").first()) as {
    n: number;
  };
  expect(row.n).toBeGreaterThan(0);
});
