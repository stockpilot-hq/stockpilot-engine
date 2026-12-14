// The local database (pnpm dev:local): every migration applied, then the large seed, must leave a usable app;
// a migration that renames a seeded column breaks here, not on someone's laptop.
import { expect, it } from "vitest";
import { makeApp } from "../../src/testkit";
import { seedScreens } from "./screens";

const NOW = () => new Date("2026-11-28T06:00:00Z");
const count = async (t: Awaited<ReturnType<typeof makeApp>>, sql: string) =>
  ((await t.db.prepare(sql).first()) as { n: number }).n;

async function seeded() {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping"); // applies every migration
  const r = await seedScreens(t.db as never, { now: NOW, large: true });
  return { t, r };
}

it("seeds about 200 stocks, each in a shard screen of one demo run", async () => {
  const { t, r } = await seeded();
  expect(r.stocks).toBeGreaterThanOrEqual(190);
  const shards = (await t.db
    .prepare("select body from screen_store where key like 'screen:%:stock-%'")
    .all()) as { results: { body: string }[] };
  const names = shards.results.flatMap((s) =>
    Object.values(
      (JSON.parse(s.body) as { body: { stocks: Record<string, { head: { name: string } }> } }).body
        .stocks,
    ).map((e) => e.head.name),
  );
  expect(new Set(names).size).toBe(r.stocks);
});

it("seeds a portfolio, watchlist, calls and news", async () => {
  const { t } = await seeded();
  expect(await count(t, "select count(*) as n from holdings")).toBeGreaterThan(50);
  expect(await count(t, "select count(*) as n from watchlist")).toBeGreaterThan(20);
  expect(await count(t, "select count(*) as n from news_impact")).toBeGreaterThan(20);
});

it("is the same every run, and seeding twice leaves the same rows", async () => {
  const a = await seeded();
  await seedScreens(a.t.db as never, { now: NOW, large: true });
  const b = await seeded();
  const dump = async (t: typeof a.t) =>
    JSON.stringify(await t.db.prepare("select key, body from screen_store order by key").all());
  expect(await dump(a.t)).toBe(await dump(b.t));
});
