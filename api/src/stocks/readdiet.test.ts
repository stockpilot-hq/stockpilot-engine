// Read diet (R31): a stock page, a list line and the monthly spend must not scan the stock list. Cloudflare bills
// rows read, so this checks every select these calls make against SQLite's query plan: a SCAN of a big table fails,
// and so does a symbol lookup that does not use its symbol index. A primary-key SEARCH on (dataset, run_id) reads the
// whole run, and D1 plans differently from the SQLite here, so a symbol lookup has to name its index.
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { stockInfo } from "./info";
import { findStock } from "./stocks";

it("findStock and stockInfo read by index on an 8,000 stock universe", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-28T06:00:00Z") });
  await t.app.request("/api/ping");
  const r = t.db.raw;
  r.exec("begin");
  r.prepare(
    "insert into pointers values ('universe','u1',null,'2026-11-27','2026-11-28',8000,null,'{}')",
  ).run();
  r.prepare(
    "insert into pointers values ('facts','f1',null,'2026-11-27','2026-11-28',8000,null,'{}')",
  ).run();
  for (let i = 0; i < 8000; i++) {
    const s = `SYM${i}`;
    const u = {
      id: `NSE:${s}`,
      symbol: s,
      exchange: "NSE",
      segment: "NSE",
      name: `Name ${s}`,
      isin: "",
      aliases: "",
      status: "listed",
    };
    r.prepare("insert into dataset_rows values ('universe','u1',?,?)").run(i, JSON.stringify(u));
    r.prepare("insert into dataset_rows values ('facts','f1',?,?)").run(
      i,
      JSON.stringify({ symbol: s, name: `Name ${s}`, sector: "Energy" }),
    );
  }
  r.exec("commit");
  const seen: { sql: string; binds: unknown[] }[] = [];
  const prepare = t.db.prepare.bind(t.db);
  t.db.prepare = ((sql: string) => {
    const st = prepare(sql);
    const bind = st.bind.bind(st);
    st.bind = ((...v: unknown[]) => {
      seen.push({ sql, binds: v });
      return bind(...v);
    }) as typeof st.bind;
    return st;
  }) as typeof t.db.prepare;

  expect((await findStock(t.db, "sym42"))?.name).toBe("Name SYM42");
  const info = await stockInfo({ d1: t.db, now: () => new Date("2026-11-28T06:00:00Z") } as never, [
    "SYM7",
    "SYM8",
  ]);
  expect(info.get("SYM7")?.sector).toBe("Energy");

  expect(seen.length).toBeGreaterThan(3);
  for (const { sql, binds } of seen.filter((s) => /^\s*select/i.test(s.sql))) {
    const plan = r.prepare(`explain query plan ${sql}`).all(...(binds as never[])) as {
      detail: string;
    }[];
    for (const p of plan) expect(p.detail, sql).not.toMatch(/^SCAN (dataset_rows|stock_history)/);
    if (!/from dataset_rows[\s\S]*json_extract\(body, '\$\.symbol'\) (in|=)/.test(sql)) continue;
    expect(sql).toMatch(/indexed by dataset_rows_(universe|facts)_symbol/);
    expect(plan.map((p) => p.detail).join(" "), sql).toMatch(
      /dataset_rows_(universe|facts)_symbol/,
    );
  }
});
