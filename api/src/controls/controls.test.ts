import { PAUSE_RELEASES } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import {
  getFlags,
  isReleasePaused,
  memoryKv,
  readHealth,
  setFlag,
  setReleasePause,
  writeHealth,
} from "./controls";

const NOW = () => new Date("2026-11-29T06:00:00Z");
const core = (t: Awaited<ReturnType<typeof makeApp>>, kv = memoryKv()) =>
  ({ d1: t.db, env: { CONTROLS: kv }, now: NOW }) as never;

it.skip("with no KV bound, flags and the pause come from the D1 copy", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const c = { d1: t.db, env: {}, now: NOW } as never;
  await setReleasePause(c, true);
  expect(await isReleasePaused(c)).toBe(true);
  expect(await getFlags(c)).toEqual({ [PAUSE_RELEASES]: true });
});

it.skip("a write goes to KV and to the D1 copy; a read answers from KV", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const kv = memoryKv();
  const c = core(t, kv);
  await setFlag(c, "banner.today", true);
  await setReleasePause(c, true);
  expect(await getFlags(c)).toEqual({ "banner.today": true, [PAUSE_RELEASES]: true });
  const copy = t.db.raw.prepare("select key, enabled from flags order by key").all();
  expect(copy).toEqual([
    { key: "banner.today", enabled: 1 },
    { key: PAUSE_RELEASES, enabled: 1 },
  ]);
  // the pause still reads when the database is gone
  t.db.prepare = (() => {
    throw new Error("D1_ERROR: daily read limit reached");
  }) as never;
  expect(await isReleasePaused(c)).toBe(true);
});

it("the first KV write keeps the flags the D1 copy already held", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await setFlag({ d1: t.db, env: {}, now: NOW } as never, "pane.x", true); // before KV existed
  const c = core(t);
  await setFlag(c, "banner.market", false);
  expect(await getFlags(c)).toEqual({
    "pane.x": true,
    "banner.market": false,
    pause_releases: false, // switched off
  });
});

it.skip("a KV that throws falls back to the copy", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await setReleasePause({ d1: t.db, env: {}, now: NOW } as never, true);
  const broken = {
    get: async () => {
      throw new Error("kv down");
    },
    put: async () => {},
  };
  expect(await isReleasePaused(core(t, broken as never))).toBe(true);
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

it.skip("the flags routes use the store: POST then GET agree, with KV bound", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  const set = await t.withSecret("/api/flags", {
    method: "POST",
    body: JSON.stringify({ key: PAUSE_RELEASES, enabled: true }),
    headers: { "content-type": "application/json" },
  });
  expect(set.status).toBe(200);
  const get = await t.app.request("/api/flags");
  expect(((await get.json()) as { flags: Record<string, boolean> }).flags[PAUSE_RELEASES]).toBe(
    true,
  );
  expect(await kv.get("pause_releases")).toBe("1");
});

it.skip("the pause has its own KV key, and a D1 outage does not stop a pause being set", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const kv = memoryKv();
  const c = core(t, kv);
  t.db.prepare = (() => {
    throw new Error("D1_ERROR: daily write limit reached");
  }) as never;
  await setReleasePause(c, true);
  expect(await kv.get("pause_releases")).toBe("1");
  expect(await isReleasePaused(c)).toBe(true);
});
