import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-30T06:00:00Z");
const watched = async (db: SqliteD1) =>
  ((await db.prepare("select count(*) as n from watchlist").first()) as { n: number }).n;

// v3.2 #297: no nightly duty reseeds the preview; each new deploy of the preview Worker seeds its database once.
it("a preview seeds its database on the first request of each new deploy, and only then", async () => {
  const db = new SqliteD1();
  const env = { SP_ENV: "preview" } as never;
  const first = await makeApp({ db, env, now: NOW, version: "d1" });
  await first.app.request("/api/ping");
  const seeded = await watched(db);
  expect(seeded).toBeGreaterThan(0);

  await db.prepare("delete from watchlist").run();
  await first.app.request("/api/ping");
  expect(await watched(db)).toBe(0); // same deploy: nothing reseeded

  const next = await makeApp({ db, env, now: NOW, version: "d2" });
  await next.app.request("/api/ping");
  expect(await watched(db)).toBe(seeded); // a new deploy: seeded again
});

it("production and dev never seed", async () => {
  for (const SP_ENV of ["dev", "production"]) {
    const db = new SqliteD1();
    const t = await makeApp({ db, env: { SP_ENV } as never, now: NOW });
    await t.app.request("/api/ping");
    expect(await watched(db)).toBe(0);
  }
});
