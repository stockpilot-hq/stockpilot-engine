// The local database (pnpm dev:local): every migration applied, then the large seed, must leave a usable app;
// a migration that renames a seeded column breaks here, not on someone's laptop.
import { FundRow, type TodayResponse } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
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

it("seeds about 200 stocks, each with a year of history", async () => {
  const { t, r } = await seeded();
  expect(r.stocks).toBeGreaterThanOrEqual(190);
  expect(await count(t, "select count(distinct symbol) as n from stock_history")).toBe(r.stocks);
  expect(
    await count(
      t,
      "select count(*) as n from (select symbol from stock_history group by symbol having count(*) < 250)",
    ),
  ).toBe(0);
  const universe = (await t.db
    .prepare(
      "select body from parts where dataset = 'universe' and part <> 'meta' and run_id = (select run_id from pointers where dataset = 'universe')",
    )
    .all()) as { results: { body: string }[] };
  const names = universe.results.flatMap((p) =>
    (JSON.parse(p.body) as { rows: { name: string }[] }).rows.map((x) => x.name),
  );
  expect(new Set(names).size).toBe(r.stocks);
});

it("seeds a portfolio, watchlist, calls, news and valid funds", async () => {
  const { t } = await seeded();
  expect(await count(t, "select count(*) as n from holdings")).toBeGreaterThan(50);
  expect(await count(t, "select count(*) as n from watchlist")).toBeGreaterThan(20);
  expect(await count(t, "select count(*) as n from calls")).toBeGreaterThan(100);
  expect(await count(t, "select count(*) as n from news_impact")).toBeGreaterThan(20);
  const list = (await (await t.app.request("/api/funds?limit=100")).json()) as {
    total: number;
    funds: { id: string }[];
  };
  expect(list.total).toBeGreaterThanOrEqual(30);
  const one = (await (await t.app.request(`/api/funds/${list.funds[0]?.id}`)).json()) as {
    fund: Record<string, unknown> & { navs: unknown[] };
  };
  const { navs, ...fund } = one.fund;
  expect(navs.length).toBeGreaterThan(50);
  FundRow.parse({ ...fund, navs_json: JSON.stringify(navs) });
});

it("is the same every run, and seeding twice leaves the same rows", async () => {
  const a = await seeded();
  await seedScreens(a.t.db as never, { now: NOW, large: true });
  const b = await seeded();
  const dump = async (t: typeof a.t) =>
    JSON.stringify([
      await t.db.prepare("select * from stock_history order by symbol, date").all(),
      await t.db
        .prepare("select dataset, part, body from parts order by dataset, run_id, part")
        .all(),
    ]);
  expect(await dump(a.t)).toBe(await dump(b.t));
  const d = (await (await a.t.app.request("/api/today")).json()) as TodayResponse;
  expect(Object.values(d.groups).flat().length).toBeGreaterThan(50);
});
