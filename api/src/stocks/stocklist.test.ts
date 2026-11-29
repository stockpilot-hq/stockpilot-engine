// R35: the stock list is published as one gzip file the browser searches. The Job stores it, finishes the `stocklist`
// run, the pointer names the file, and a cold read of the file touches one row, not the 8,000-stock universe.
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

const rows = Array.from({ length: 1600 }, (_, i) => ({
  symbol: `SYM${i}`,
  name: `Name ${i}`,
  exchange: "NSE",
  segment: "NSE",
  aliases: `name ${i}|sym${i}`,
  status: "listed",
}));
function file(run_id: string) {
  const body = JSON.stringify({ run_id, as_of: "2026-11-29", rows });
  const sha = createHash("sha256").update(body).digest("hex");
  return {
    name: `stocklist.${sha.slice(0, 12)}.json`,
    sha256: sha,
    gz_b64: gzipSync(body).toString("base64"),
    rows: rows.length,
  };
}

it("stores the file, publishes the run, and serves it gzip with year-long caching from one row", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-29T02:00:00Z") });
  await t.app.request("/api/ping");
  const f = file("universe-20261129-aaaa1111");
  const put = await t.signed("POST", "/api/stocks/list-file", {
    name: f.name,
    sha256: f.sha256,
    run_id: "universe-20261129-aaaa1111",
    gz_b64: f.gz_b64,
  });
  expect(put.status).toBe(200);
  const done = await t.signed("POST", "/api/publish/finish", {
    dataset: "stocklist",
    run_id: "universe-20261129-aaaa1111",
    source: "exchange lists",
    fetched_at: "2026-11-29T07:30:00+05:30",
    as_of: "2026-11-29",
    file: { name: f.name, sha256: f.sha256, rows: f.rows },
  });
  expect(((await done.json()) as { published: boolean }).published).toBe(true);

  const ptr = (await (await t.app.request("/api/data/stocklist")).json()) as { file: string };
  expect(ptr.file).toBe(`/data/${f.name}`);

  const seen: string[] = [];
  const prepare = t.db.prepare.bind(t.db);
  t.db.prepare = ((sql: string) => {
    seen.push(sql);
    return prepare(sql);
  }) as typeof t.db.prepare;
  const res = await t.app.request(ptr.file);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-encoding")).toBe("gzip");
  expect(res.headers.get("cache-control")).toContain("immutable");
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatch(/from stocklist_files where name = \?/);
});

it("refuses a file whose name or content does not match its hash, and keeps only the newest two", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-29T02:00:00Z") });
  await t.app.request("/api/ping");
  const f = file("r1");
  const bad = { name: f.name, sha256: f.sha256, run_id: "r1" };
  expect(
    (await t.signed("POST", "/api/stocks/list-file", { ...bad, gz_b64: file("other").gz_b64 }))
      .status,
  ).toBe(400);
  expect(
    (
      await t.signed("POST", "/api/stocks/list-file", {
        ...bad,
        name: "stocklist.000000000000.json",
        gz_b64: f.gz_b64,
      })
    ).status,
  ).toBe(400);
  let n = 0;
  for (const id of ["r1", "r2", "r3"]) {
    const g = file(id);
    n++;
    const t2 = await t.signed("POST", "/api/stocks/list-file", {
      name: g.name,
      sha256: g.sha256,
      run_id: id,
      gz_b64: g.gz_b64,
    });
    expect(t2.status).toBe(200);
  }
  const left = (
    t.db.raw.prepare("select count(*) as n from stocklist_files").get() as { n: number }
  ).n;
  expect([n, left]).toEqual([3, 2]);
});
