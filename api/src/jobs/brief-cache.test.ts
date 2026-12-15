// A repeat brief returns the cached answer; the gate has no budget.
import { expect, it } from "vitest";
import { jobsApp } from "./testkit";

const ask = (t: Awaited<ReturnType<typeof jobsApp>>, brief: string, kind = "model_read") =>
  t.signed("POST", "/api/model/claim", { kind, model: "haiku", brief_hash: brief });

it("a repeat brief returns the cached answer and costs nothing", async () => {
  const t = await jobsApp();
  expect(await (await ask(t, "same")).json()).toEqual({ cached: false });
  const stored = await t.signed("POST", "/api/model/answer", {
    kind: "model_read",
    model: "haiku",
    brief_hash: "same",
    answer: "Hold.",
  });
  expect(stored.status).toBe(200);
  for (let i = 0; i < 3; i++) {
    const again = await ask(t, "same");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ cached: true, answer: "Hold." });
  }
});

it("the cache is keyed by model and by day", async () => {
  let now = new Date("2026-11-27T05:00:00Z");
  const t = await jobsApp({ now: () => now });
  await t.signed("POST", "/api/model/answer", {
    kind: "model_read",
    model: "haiku",
    brief_hash: "x",
    answer: "A",
  });
  const other = await t.signed("POST", "/api/model/claim", {
    kind: "model_read",
    model: "sonnet",
    brief_hash: "x",
  });
  expect(await other.json()).toEqual({ cached: false }); // another model is a different key
  now = new Date("2026-11-28T05:00:00Z");
  expect(await (await ask(t, "x")).json()).toEqual({ cached: false }); // new day: no cache
});

it("only the Jobs' signed calls reach the gate, and unknown kinds are refused", async () => {
  const t = await jobsApp();
  expect((await t.app.request("/api/model/claim", { method: "POST", body: "{}" })).status).toBe(
    401,
  );
  expect((await ask(t, "b", "not_a_kind")).status).toBe(400);
});
