// Skipped while the release pause is switched off (RELEASE_PAUSE_ON).
// The release pause for agents: one signed door call sets or clears it, with a reason on record.
import { PAUSE_RELEASES } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { sign } from "../app";
import { isReleasePaused, memoryKv, readPauseLog } from "../controls/controls";
import { KEY, makeApp } from "../testkit";

const T0 = new Date("2026-11-30T06:00:00Z");
const secs = (d: Date) => Math.floor(d.getTime() / 1000);
let n = 0;
const nonce = () => `nonce-${String(++n).padStart(8, "0")}-abcdefgh`;

async function setup() {
  const kv = memoryKv();
  const clock = { at: T0 };
  const t = await makeApp({ now: () => clock.at, env: { CONTROLS: kv } as never });
  const door = async (body: unknown, key = KEY, signature?: string) => {
    const raw = JSON.stringify(body);
    return t.app.request("/api/door/release-pause", {
      method: "POST",
      body: raw,
      headers: {
        "content-type": "application/json",
        ...(signature === "" ? {} : { "x-signature": signature ?? (await sign(key, raw)) }),
      },
    });
  };
  const good = (over: Record<string, unknown> = {}) => ({
    paused: true,
    reason: "smoke went red on the last deploy",
    ts: secs(clock.at),
    nonce: nonce(),
    ...over,
  });
  return {
    ...t,
    kv,
    clock,
    door,
    good,
    ctx: { d1: t.db, env: { CONTROLS: kv }, now: () => clock.at } as never,
  };
}

it.skip("a signed, fresh request with a reason sets and clears the pause and stores who, when and why", async () => {
  const s = await setup();
  expect(await isReleasePaused(s.ctx)).toBe(false); // off by default
  const on = await s.door(s.good());
  expect(on.status).toBe(200);
  expect(await on.json()).toEqual({ paused: true });
  expect(await isReleasePaused(s.ctx)).toBe(true);

  s.clock.at = new Date("2026-11-30T06:10:00Z");
  const off = await s.door(s.good({ paused: false, reason: "fixed forward, smoke green" }));
  expect(off.status).toBe(200);
  expect(await isReleasePaused(s.ctx)).toBe(false);

  expect(await readPauseLog(s.ctx)).toEqual([
    {
      paused: false,
      actor: "agent",
      at: "2026-11-30T11:40:00+05:30",
      reason: "fixed forward, smoke green",
    },
    {
      paused: true,
      actor: "agent",
      at: "2026-11-30T11:30:00+05:30",
      reason: "smoke went red on the last deploy",
    },
  ]);
});

it.skip("the actor a signed caller names is stored", async () => {
  const s = await setup();
  await s.door(s.good({ actor: "session-08a3" }));
  expect((await readPauseLog(s.ctx))[0]?.actor).toBe("session-08a3");
});

it.skip("an unsigned or wrongly signed request is refused and changes nothing", async () => {
  const s = await setup();
  const none = await s.door(s.good(), KEY, "");
  expect(none.status).toBe(401);
  const wrong = await s.door(s.good(), "w".repeat(40));
  expect(wrong.status).toBe(401);
  expect(await isReleasePaused(s.ctx)).toBe(false);
  expect(await readPauseLog(s.ctx)).toEqual([]);
});

it.skip("a stale or future timestamp is refused with that reason", async () => {
  const s = await setup();
  for (const ts of [secs(T0) - 301, secs(T0) + 301]) {
    const r = await s.door(s.good({ ts }));
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/timestamp/);
  }
  expect(await isReleasePaused(s.ctx)).toBe(false);
  // inside the window is fine
  expect((await s.door(s.good({ ts: secs(T0) - 299 }))).status).toBe(200);
});

it.skip("a replayed nonce is refused, even with a new signature over a new body", async () => {
  const s = await setup();
  const first = s.good();
  expect((await s.door(first)).status).toBe(200);
  const replay = await s.door(first);
  expect(replay.status).toBe(409);
  expect(((await replay.json()) as { error: string }).error).toMatch(/nonce/);
  const flipped = await s.door({ ...first, paused: false });
  expect(flipped.status).toBe(409);
  expect(await isReleasePaused(s.ctx)).toBe(true);
  expect(await readPauseLog(s.ctx)).toHaveLength(1);
});

it.skip("a missing, blank or too-short reason is refused", async () => {
  const s = await setup();
  const { reason: _omitted, ...noReason } = s.good();
  for (const body of [
    noReason,
    s.good({ reason: "" }),
    s.good({ reason: "   " }),
    s.good({ reason: "ok" }),
  ]) {
    const r = await s.door(body);
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/reason/);
  }
  expect(await isReleasePaused(s.ctx)).toBe(false);
});

it.skip("a missing nonce or timestamp is refused", async () => {
  const s = await setup();
  expect((await s.door({ paused: true, reason: "no nonce or time here" })).status).toBe(400);
  expect((await s.door(s.good({ nonce: "short" }))).status).toBe(400);
});

it.skip("the owner's switch still works and records the owner as the actor", async () => {
  const s = await setup();
  const r = await s.app.request("/api/admin/release-pause", {
    method: "PUT",
    body: JSON.stringify({ paused: true }),
    headers: { "content-type": "application/json" },
  });
  expect(r.status).toBe(200);
  const state = (await (await s.app.request("/api/admin/state")).json()) as {
    flags: Record<string, boolean>;
  };
  expect(state.flags[PAUSE_RELEASES]).toBe(true);
  const [entry] = await readPauseLog(s.ctx);
  expect(entry).toMatchObject({ paused: true, actor: "owner", at: "2026-11-30T11:30:00+05:30" });
});

it.skip("without the controls store the door says so and changes nothing", async () => {
  const t = await makeApp({ now: () => T0 });
  const raw = JSON.stringify({
    paused: true,
    reason: "no store bound here",
    ts: secs(T0),
    nonce: nonce(),
  });
  const r = await t.app.request("/api/door/release-pause", {
    method: "POST",
    body: raw,
    headers: { "x-signature": await sign(KEY, raw) },
  });
  expect(r.status).toBe(503);
});
