// A Job's result goes to the controls store when it ends (brief D16): ok, red or skipped, rows used, time.
import { expect, it } from "vitest";
import { memoryKv, readHealth } from "../controls/controls";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-29T06:00:00Z");

async function begun(kv = memoryKv()) {
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  const run_id = "calendar-20261129-aaaa0001";
  const b = await t.signed("POST", "/api/job/begin", { kind: "calendar", subject: "all", run_id });
  expect(b.status).toBe(200);
  const c = { d1: t.db, env: { CONTROLS: kv }, now: NOW } as never;
  return { t, run_id, c, kv };
}

it("a finished Job writes ok with its rows used", async () => {
  const { t, run_id, c } = await begun();
  const r = await t.signed("POST", "/api/job/end", {
    run_id,
    status: "done",
    result: "x",
    rows: 42,
  });
  expect(r.status).toBe(200);
  expect(await readHealth(c, "calendar")).toMatchObject({ status: "ok", rows: 42 });
});

it("a failed Job writes red with the reason", async () => {
  const { t, run_id, c } = await begun();
  await t.signed("POST", "/api/job/end", { run_id, status: "failed", error: "boom", rows: 3 });
  expect(await readHealth(c, "calendar")).toMatchObject({ status: "red", rows: 3, detail: "boom" });
});

it("a Job the write door refused for budget writes skipped, not red", async () => {
  const { t, run_id, c } = await begun();
  await t.signed("POST", "/api/job/end", {
    run_id,
    status: "done",
    result: "x",
    rows: 0,
    skipped: "budget",
  });
  expect(await readHealth(c, "calendar")).toMatchObject({ status: "skipped", detail: "budget" });
});

it("ending still works with no KV bound", async () => {
  const t = await makeApp({ now: NOW });
  const run_id = "calendar-20261129-aaaa0002";
  await t.signed("POST", "/api/job/begin", { kind: "calendar", subject: "all", run_id });
  const r = await t.signed("POST", "/api/job/end", { run_id, status: "done", result: "x" });
  expect(r.status).toBe(200);
});
