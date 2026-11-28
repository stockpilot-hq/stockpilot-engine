import { expect, it } from "vitest";
import { makeApp } from "../api/src/testkit";

it("the door takes v2's feedback rows and a rerun changes nothing", async () => {
  const { signed, db } = await makeApp();
  const row = {
    id: "ask-1",
    text: "made-up ask",
    understanding: null,
    status: "received",
    ticket: null,
    stale_ticket: null,
    created_at: "2026-11-25T09:15:00+05:30",
    reviewed_at: null,
    updated_at: "2026-11-25T09:15:00+05:30",
  };
  for (let i = 0; i < 2; i++) {
    const res = await signed("POST", "/api/ingest", {
      dataset: "feedback",
      run_id: "m-1",
      rows: [row],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, held_back: 0 });
  }
  const n = await db.prepare("select count(*) as n from feedback").first<{ n: number }>();
  expect(n?.n).toBe(1);
});

it("holds back a feedback row that does not fit and keeps the rest", async () => {
  const { signed } = await makeApp();
  const res = await signed("POST", "/api/ingest", {
    dataset: "feedback",
    run_id: "m-2",
    rows: [{ id: "x", text: "", status: "bogus" }],
  });
  expect(await res.json()).toEqual({ accepted: 0, held_back: 1 });
});
