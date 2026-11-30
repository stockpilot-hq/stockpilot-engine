// The retry chain reads today's write count before it spends rows on a retry (spec 194, ticket 198, D13).
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

it("a signed GET answers today's writes and the limit, and an unsigned one is refused", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-28T06:00:00Z") });
  const r = await t.signed("GET", "/api/health/writes");
  expect(r.status).toBe(200);
  const body = (await r.json()) as { used: number; limit: number };
  expect(body.limit).toBe(100_000);
  expect(body.used).toBeGreaterThanOrEqual(0);
  expect((await t.app.request("/api/health/writes")).status).toBeGreaterThanOrEqual(401);
});
