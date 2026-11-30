import { expect, it } from "vitest";
import { fakeGithub } from "../../../adapters/src/github";
import {
  changeReleasePause,
  memoryKv,
  readHealth,
  readPauseLog,
  setReleasePause,
} from "../controls/controls";
import { renderEmail } from "../email/render";
import { readCloudflareUsage, storeCloudflareUsage } from "../monitor/usage";
import { makeApp } from "../testkit";
import { jobHealthLines, recordJobResult } from "./jobhealth";

const NOW = () => new Date("2026-11-29T06:00:00Z");
const refuse = (t: Awaited<ReturnType<typeof makeApp>>) => {
  t.db.prepare = (() => {
    throw new Error("D1_ERROR: daily read limit reached");
  }) as never;
};

it.skip("a refusing database still answers the pause, so deploy and rollback still read it (D9)", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  await setReleasePause({ d1: t.db, env: { CONTROLS: kv }, now: NOW } as never, true);
  refuse(t);
  const res = await t.app.request("/api/status");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ paused: true, db: "refused", version: "v1" });
});

it.skip("a paused status names who paused, when and why, from the pause log, even with the database refusing", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  const c = { d1: t.db, env: { CONTROLS: kv }, now: NOW } as never;
  await changeReleasePause(c, {
    paused: true,
    actor: "agent",
    reason: "red smoke on the last deploy",
  });
  expect(await (await t.app.request("/api/status")).json()).toMatchObject({
    paused: true,
    pause: { actor: "agent", reason: "red smoke on the last deploy" },
  });
  refuse(t);
  expect(await (await t.app.request("/api/status")).json()).toMatchObject({
    paused: true,
    pause: { actor: "agent" },
  });
});

it.skip("the public status shows a role, never a signed-in person's name", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  const c = { d1: t.db, env: { CONTROLS: kv }, now: NOW } as never;
  await changeReleasePause(c, { paused: true, actor: "someone-signed-in", reason: "owner switch" });
  const body = await (await t.app.request("/api/status")).text();
  expect(JSON.parse(body).pause.actor).toBe("owner");
  expect(body).not.toContain("someone-signed-in");
  await changeReleasePause(c, { paused: false, actor: "bench", reason: "bench is green again" });
  await changeReleasePause(c, { paused: true, actor: "bench", reason: "bench went red" });
  expect(JSON.parse(await (await t.app.request("/api/status")).text()).pause.actor).toBe("bench");
  // the log itself keeps the full actor, for Admin
  expect((await readPauseLog(c))[2]?.actor).toBe("someone-signed-in");
});

it.skip("the public pause reason is capped and carries no control character", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  const c = { d1: t.db, env: { CONTROLS: kv }, now: NOW } as never;
  await changeReleasePause(c, {
    paused: true,
    actor: "agent",
    reason: `line one\r\n::error::two\u0007${"y".repeat(500)}`,
  });
  const { pause } = (await (await t.app.request("/api/status")).json()) as {
    pause: { reason: string };
  };
  expect(pause.reason.length).toBeLessThanOrEqual(200);
  expect(pause.reason).not.toMatch(/\p{Cc}/u);
  expect(pause.reason).toContain("line one");
  // the log keeps the whole reason, for Admin
  expect((await readPauseLog(c))[0]?.reason.length).toBeGreaterThan(500);
});

it("a Job's detail of many misses is kept whole, up to 2000 characters", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping");
  const c = { d1: t.db, env: { CONTROLS: kv }, now: NOW } as never;
  const detail = `missed ${Array.from({ length: 150 }, (_, i) => `ZQX${String(i).padStart(3, "0")}`).join(", ")}`;
  expect(detail.length).toBeGreaterThan(300);
  const res = await t.signed("POST", "/api/health/job", { job: "usprices", outcome: "ok", detail });
  expect(res.status).toBe(200);
  expect((await readHealth(c, "usprices"))?.detail).toBe(detail);
  const tooLong = await t.signed("POST", "/api/health/job", {
    job: "usprices",
    outcome: "ok",
    detail: "z".repeat(2001),
  });
  expect(tooLong.status).toBe(400);
});

it("an unpaused status carries no pause note", async () => {
  const t = await makeApp({ now: NOW, env: { CONTROLS: memoryKv() } as never });
  await t.app.request("/api/ping");
  expect(await (await t.app.request("/api/status")).json()).not.toHaveProperty("pause");
});

it.skip("an unreadable pause is a 503, never 'not paused'", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  refuse(t);
  expect((await t.app.request("/api/status")).status).toBe(503);
});

it("a refused Job is skipped (amber) and opens no issue; a failure is red and opens one, once", async () => {
  const t = await makeApp({ now: NOW });
  const c = { d1: t.db, env: { CONTROLS: memoryKv() }, now: NOW } as never;
  const gh = fakeGithub();
  const skip = await recordJobResult(
    c,
    { job: "history", outcome: "refused", rows: 0, detail: "write door: budget" },
    gh,
  );
  expect(skip.status).toBe("skipped");
  expect(gh.issues).toHaveLength(0);
  await recordJobResult(c, { job: "history", outcome: "error", rows: 0, detail: "boom" }, gh);
  await recordJobResult(c, { job: "history", outcome: "error", rows: 0, detail: "boom" }, gh);
  expect(gh.issues).toHaveLength(1);
  expect((await readHealth(c, "history"))?.status).toBe("red");
});

it("a body that is not JSON is a 400, not a 500", async () => {
  const t = await makeApp({ now: NOW });
  const raw = "{nope";
  const { sign } = await import("../app");
  const res = await t.app.request("/api/health/job", {
    method: "POST",
    body: raw,
    headers: { "x-signature": await sign("k".repeat(40), raw) },
  });
  expect(res.status).toBe(400);
});

it("the job-result route takes a signed post and rejects a bad one", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  const ok = await t.signed("POST", "/api/health/job", { job: "news", outcome: "refused" });
  expect(await ok.json()).toMatchObject({ status: "skipped" });
  expect(
    (await t.signed("POST", "/api/health/job", { job: "N E W S", outcome: "ok" })).status,
  ).toBe(400);
});

it("the morning email carries the day's Job health, amber for skipped, from a local render", async () => {
  const t = await makeApp({ now: NOW });
  const c = { d1: t.db, env: { CONTROLS: memoryKv() }, now: NOW } as never;
  await recordJobResult(c, { job: "news", outcome: "ok", rows: 40 });
  await recordJobResult(c, { job: "history", outcome: "refused", rows: 0, detail: "budget" });
  const jobs = await jobHealthLines(c, ["news", "history", "funds"]);
  const html = renderEmail({ date: "2026-11-29", news: [], health: null, jobs }, "owner");
  expect(html).toContain("Job health");
  expect(html).toContain("🟠 history: skipped");
  expect(html).toContain("🟢 news: ok, 40 rows");
  expect(renderEmail({ date: "2026-11-29", news: [], health: null, jobs }, "father")).not.toContain(
    "Job health",
  );
});

it("Cloudflare usage is read from analytics into the health record; a failed read is skipped, not red", async () => {
  const f = (async () =>
    new Response(
      JSON.stringify({
        data: {
          viewer: {
            accounts: [
              { d1: [{ sum: { rowsRead: 10, rowsWritten: 2 } }], w: [{ sum: { requests: 5 } }] },
            ],
          },
        },
      }),
    )) as never;
  expect(
    await readCloudflareUsage({ CF_ACCOUNT_ID: "a", CF_ANALYTICS_TOKEN: "t" }, NOW(), f),
  ).toEqual({ rowsRead: 10, rowsWritten: 2, requests: 5 });
  const t = await makeApp({ now: NOW });
  const c = {
    d1: t.db,
    env: { CONTROLS: memoryKv(), CF_ACCOUNT_ID: "a", CF_ANALYTICS_TOKEN: "t" },
    now: NOW,
  } as never;
  await storeCloudflareUsage(c, { f });
  expect((await readHealth(c, "cloudflare"))?.status).toBe("ok");
  let calls = 0;
  const counting = (async () => {
    calls++;
    return new Response("no", { status: 500 });
  }) as never;
  expect(await storeCloudflareUsage(c, { f: counting, oncePerDay: true })).toContain(
    "already stored",
  );
  expect(calls).toBe(0);
  await storeCloudflareUsage(c, { f: (async () => new Response("no", { status: 500 })) as never });
  expect((await readHealth(c, "cloudflare"))?.status).toBe("skipped");
});
