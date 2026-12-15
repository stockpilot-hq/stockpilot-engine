// The model gate has no daily budget: a Job's own run bounds its model use (#251).
import { expect, it } from "vitest";
import { jobsApp } from "./testkit";

it("a model Job asked 100 times in a day is never answered 'Next update tomorrow'", async () => {
  const t = await jobsApp();
  for (let i = 0; i < 100; i++) {
    const res = await t.signed("POST", "/api/model/claim", {
      kind: "model_read",
      model: "haiku",
      brief_hash: `brief-${i}`,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cached: false });
  }
});
