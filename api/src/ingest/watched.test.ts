import { expect, it } from "vitest";
import { makeApp } from "../testkit";

it("lists the watched stocks for a signed Job and refuses an unsigned call", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-29T06:00:00Z") });
  await t.app.request("/api/ping");
  t.db.raw
    .prepare("insert into watchlist (id, kind, name, added_at) values (?, ?, ?, ?), (?, ?, ?, ?)")
    .run(
      "abc",
      "stock",
      null,
      "2026-11-01T00:00:00+05:30",
      "xyz",
      "fund",
      null,
      "2026-11-01T00:00:00+05:30",
    );
  const ok = await t.signed("GET", "/api/ingest/watched-symbols");
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ symbols: ["ABC"] });
  expect((await t.app.request("/api/ingest/watched-symbols")).status).toBe(401);
});
