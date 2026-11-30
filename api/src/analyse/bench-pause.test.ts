// Skipped while the release pause is switched off (RELEASE_PAUSE_ON).
// The bench and the release pause (#271): every bench change is on the pause log, the bench lifts only a pause it
// set, and any other change (Admin switch, agent door, watcher) clears the bench's claim.
import type { BenchReport } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { sign } from "../app";
import { changeReleasePause, isReleasePaused, memoryKv, readPauseLog } from "../controls/controls";
import { KEY, makeApp } from "../testkit";

const report = (red: string[] = []): BenchReport => ({
  fingerprint: `fp-${red.length}`,
  model: "haiku",
  scores: { n: 30, form_ok: 30, form_rate: 1, hit_rate: 0.6, decided: 14, code_hit_rate: 0.55 },
  problems: {},
  comparison: { form_rate: 1, agreement: 0.9, passed: true, forecast_model: "haiku" },
  forecast_model: "haiku",
  red,
});

async function setup() {
  const kv = memoryKv();
  const t = await makeApp({ env: { CONTROLS: kv } as never });
  await t.app.request("/api/ping"); // creates the tables
  const ctx = { d1: t.db, env: { CONTROLS: kv }, now: () => new Date() } as never;
  const agentDoor = async (paused: boolean) => {
    const raw = JSON.stringify({
      paused,
      reason: "fixed forward, checks green",
      ts: Math.floor(Date.now() / 1000),
      nonce: `n-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
    });
    return t.app.request("/api/door/release-pause", {
      method: "POST",
      body: raw,
      headers: { "content-type": "application/json", "x-signature": await sign(KEY, raw) },
    });
  };
  return { ...t, kv, ctx, agentDoor };
}

it.skip("a red bench pauses with itself on the log, and a green one lifts its own pause and logs it", async () => {
  const s = await setup();
  await s.signed("POST", "/api/bench/report", report(["form checks 80% are under 95%"]));
  expect(await isReleasePaused(s.ctx)).toBe(true);
  await s.signed("POST", "/api/bench/report", report());
  expect(await isReleasePaused(s.ctx)).toBe(false);
  const log = await readPauseLog(s.ctx);
  expect(log.map((e) => [e.paused, e.actor])).toEqual([
    [false, "bench"],
    [true, "bench"],
  ]);
  expect(log[1]?.reason).toContain("form checks 80%");
});

it.skip("an agent's change clears the bench claim, so a green bench never lifts the agent's pause", async () => {
  const s = await setup();
  await s.signed("POST", "/api/bench/report", report(["red"]));
  expect((await s.agentDoor(false)).status).toBe(200);
  expect((await s.agentDoor(true)).status).toBe(200); // the agent's own pause now
  await s.signed("POST", "/api/bench/report", report());
  expect(await isReleasePaused(s.ctx)).toBe(true);
});

it.skip("the Admin switch clears the bench claim", async () => {
  const s = await setup();
  await s.signed("POST", "/api/bench/report", report(["red"]));
  await changeReleasePause(s.ctx, { paused: false, actor: "owner", reason: "Admin switch" });
  await changeReleasePause(s.ctx, { paused: true, actor: "owner", reason: "Admin switch" });
  await s.signed("POST", "/api/bench/report", report());
  expect(await isReleasePaused(s.ctx)).toBe(true);
});

it.skip("a red bench while an agent's pause is on leaves the claim alone, so its green never lifts that pause", async () => {
  const s = await setup();
  await s.agentDoor(true);
  await s.signed("POST", "/api/bench/report", report(["red"]));
  await s.signed("POST", "/api/bench/report", report());
  expect(await isReleasePaused(s.ctx)).toBe(true);
  expect((await readPauseLog(s.ctx)).map((e) => e.actor)).toEqual(["agent"]);
});

it.skip("repeated red reports log one pause and keep the bench's claim", async () => {
  const s = await setup();
  await s.signed("POST", "/api/bench/report", report(["red"]));
  await s.signed("POST", "/api/bench/report", report(["red again"]));
  expect(await readPauseLog(s.ctx)).toHaveLength(1);
  await s.signed("POST", "/api/bench/report", report());
  expect(await isReleasePaused(s.ctx)).toBe(false);
});
