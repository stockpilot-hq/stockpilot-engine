// #256: every published Part is also kept in the controls KV (the same Part in a second place), within a put budget.
// Rows: local only (an in-memory SQLite stands in for D1, a Map for KV).
import { KV_DAILY_PUTS, PARTS_KV_SHARE } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { type KvLike, writeHealth } from "../controls/controls";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-29T06:00:00Z");
const CAP = KV_DAILY_PUTS * PARTS_KV_SHARE;

/** A KV that counts its puts and lets a test read what is stored. */
function spyKv() {
  const store = new Map<string, string>();
  const puts: string[] = [];
  const kv: KvLike = {
    get: async (k) => store.get(k) ?? null,
    put: async (k, v) => {
      puts.push(k);
      store.set(k, v);
    },
  };
  return { kv, store, puts };
}

const post = (t: Awaited<ReturnType<typeof makeApp>>, body: unknown) =>
  t.signed("POST", "/api/publish/parts", body);
const batch = (parts: { part: string; body: unknown }[], extra: Record<string, unknown> = {}) => ({
  dataset: "facts",
  run_id: "r1",
  expected_rows: parts.length,
  parts,
  ...extra,
});
const partKeys = (store: Map<string, string>) =>
  [...store.keys()].filter((k) => k.startsWith("part:"));

it("a published Part is also written to the controls KV, and an unchanged body writes nothing", async () => {
  const s = spyKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: s.kv } as never });
  const b = batch([{ part: "all", body: { rows: [{ a: 1 }] } }]);
  await post(t, b);
  expect(partKeys(s.store)).toEqual(["part:facts/all"]);
  const entry = JSON.parse(s.store.get("part:facts/all") as string);
  expect(entry).toMatchObject({ run_id: "r1", body: { rows: [{ a: 1 }] } });
  expect(typeof entry.at).toBe("string");

  const before = s.puts.length;
  await post(t, b); // same run, same body: the database writes nothing, so neither does KV
  expect(s.puts.length).toBe(before);
});

it("Part puts stay within 30% of the daily KV puts, shared with health puts, and the largest datasets go first", async () => {
  const s = spyKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: s.kv } as never });
  // 350 parts of growing size, sent largest first in batches of 100 (as the Job client sends them).
  const all = Array.from({ length: 350 }, (_, i) => ({
    part: `s${String(i).padStart(4, "0")}`,
    body: { pad: "x".repeat(10 + i) },
  })).reverse();
  for (let i = 0; i < all.length; i += 100) await post(t, batch(all.slice(i, i + 100)));
  expect(s.puts.length).toBeLessThanOrEqual(CAP);
  const kept = partKeys(s.store).length;
  expect(kept).toBeGreaterThan(CAP - 10); // the budget is used, not wasted
  // The parts kept are the largest ones: every one of the 20 largest is there, the smallest is not.
  expect(s.store.has("part:facts/s0349")).toBe(true);
  expect(s.store.has("part:facts/s0330")).toBe(true);
  expect(s.store.has("part:facts/s0000")).toBe(false);
});

it("inside one batch the largest Parts are put first when the cap leaves room for only some", async () => {
  const s = spyKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: s.kv } as never });
  // Health puts already used 260 of the 300 today.
  await s.kv.put("kvputs:2026-11-29", JSON.stringify({ used: 260 }));
  s.puts.length = 0;
  const parts = Array.from({ length: 100 }, (_, i) => ({
    part: `s${String(i).padStart(4, "0")}`,
    body: { pad: "x".repeat(10 + i) },
  }));
  await post(t, batch(parts));
  const kept = partKeys(s.store);
  expect(kept.length).toBe(CAP - 260 - 1); // minus the one put that records the count
  expect(s.store.has("part:facts/s0099")).toBe(true);
  expect(s.store.has("part:facts/s0000")).toBe(false);
  expect(s.puts.length).toBeLessThanOrEqual(CAP - 260);
});

it("a Job health put counts against the same budget", async () => {
  const s = spyKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: s.kv } as never });
  const ctx = { d1: t.db, env: t.env, now: NOW } as never;
  await writeHealth(ctx, "facts", { status: "ok", rows: 1, at: "2026-11-29T11:30:00+05:30" });
  expect(JSON.parse(s.store.get("kvputs:2026-11-29") as string).used).toBe(2); // the health put and the count's own put
});

it("no per-person data reaches KV: only shared daily datasets are Parts, and only part keys are written", async () => {
  const s = spyKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: s.kv } as never });
  const res = await post(t, batch([{ part: "all", body: { rows: [] } }], { dataset: "feedback" }));
  expect(res.status).toBe(400);
  await post(t, batch([{ part: "all", body: { rows: [] } }], { dataset: "documents" }));
  expect(partKeys(s.store)).toEqual([]);
  await post(t, batch([{ part: "all", body: { rows: [1] } }]));
  expect([...s.store.keys()].every((k) => k.startsWith("part:") || k.startsWith("kvputs:"))).toBe(
    true,
  );
});
