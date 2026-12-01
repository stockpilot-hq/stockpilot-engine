// The bench's door: the status gives the Job the fingerprint it last scored and the comparison. (Ported from the
// deleted checks/C-131-1; the release-pause parts of that check went with the pause.)
import type { BenchReport } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

const report = (over: Partial<BenchReport> = {}): BenchReport => ({
  fingerprint: "fp1",
  model: "haiku",
  scores: { n: 30, form_ok: 30, form_rate: 1, hit_rate: 0.6, decided: 14, code_hit_rate: 0.55 },
  problems: {},
  comparison: { form_rate: 1, agreement: 0.9, passed: true, forecast_model: "haiku" },
  forecast_model: "haiku",
  red: [],
  ...over,
});

it("the status gives the Job the fingerprint it last scored and the comparison", async () => {
  const t = await makeApp();
  expect(await (await t.signed("GET", "/api/bench/status")).json()).toMatchObject({
    fingerprint: null,
    comparison: null,
  });
  expect((await t.signed("POST", "/api/bench/report", report())).status).toBe(200);
  const s = (await (await t.signed("GET", "/api/bench/status")).json()) as {
    fingerprint: string;
    forecast_model: string;
    comparison: { passed: boolean };
  };
  expect(s.fingerprint).toBe("fp1");
  expect(s.forecast_model).toBe("haiku");
  expect(s.comparison.passed).toBe(true);
});
