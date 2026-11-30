import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { getFlags, memoryKv, readHealth, setFlag, writeHealth } from "./controls";

const NOW = () => new Date("2026-11-29T06:00:00Z");
const core = (t: Awaited<ReturnType<typeof makeApp>>, kv = memoryKv()) =>
  ({ d1: t.db, env: { CONTROLS: kv }, now: NOW }) as never;

it("a write goes to KV and to the D1 copy; a read answers from KV", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const c = core(t);
  await setFlag(c, "banner.today", true);
  expect(await getFlags(c)).toEqual({ "banner.today": true });
  expect(t.db.raw.prepare("select key, enabled from flags order by key").all()).toEqual([
    { key: "banner.today", enabled: 1 },
  ]);
});

it("the first KV write keeps the flags the D1 copy already held", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await setFlag({ d1: t.db, env: {}, now: NOW } as never, "pane.x", true); // before KV existed
  const c = core(t);
  await setFlag(c, "banner.market", false);
  expect(await getFlags(c)).toEqual({ "pane.x": true, "banner.market": false });
});

it("a KV that throws falls back to the copy", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await setFlag({ d1: t.db, env: {}, now: NOW } as never, "pane.x", true);
  const broken = {
    get: async () => {
      throw new Error("kv down");
    },
    put: async () => {},
  };
  expect(await getFlags(core(t, broken as never))).toEqual({ "pane.x": true });
});

it("health is written and read per Job, in KV only", async () => {
  const t = await makeApp({ now: NOW });
  const c = core(t);
  await writeHealth(c, "news", {
    status: "skipped",
    rows: 0,
    at: "2026-11-29T11:30:00+05:30",
    detail: "budget",
  });
  expect(await readHealth(c, "news")).toMatchObject({ status: "skipped", rows: 0 });
  expect(await readHealth(c, "other")).toBeNull();
});
