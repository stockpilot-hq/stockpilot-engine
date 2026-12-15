import { AdminOverview } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { writeHealth } from "./healthtable";

it("admin overview parses, a red Job needs you, a click writes one count", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/ping");
  await writeHealth({ d1: db }, "forecast", {
    status: "red",
    rows: 0,
    at: "2026-11-28T09:01:00+05:30",
    detail: "boom",
  });
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o.jobs.find((j) => j.job === "forecast")?.status).toBe("red");
  expect(o.needs_you.some((n) => n.kind === "job")).toBe(true);
  for (let i = 0; i < 2; i++)
    await app.request("/api/usage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ screen: "admin", button: "x" }),
    });
  expect(AdminOverview.parse(await (await app.request("/api/admin")).json()).usage[0]?.n).toBe(2);
});

it("a received ask stays out of Needs you (the Feedback screen lists it)", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/admin");
  await db
    .prepare(
      "insert into feedback (id, text, status, created_at, updated_at) values ('fb-1','make it bigger','received','2026-11-28T09:00:00+05:30','2026-11-28T09:00:00+05:30')",
    )
    .run();
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o.needs_you.some((n) => n.kind === "feedback")).toBe(false);
});

it("admin overview lists keys by name and date only", async () => {
  const { app } = await makeApp();
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o.keys.length).toBeGreaterThan(0);
  for (const k of o.keys)
    expect(Object.keys(k).sort()).toEqual(["days_left", "expires_on", "name"]);
});
