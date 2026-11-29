// The father's email never carries the owner's technical lines; call changes list only real changes on stocks we follow.
import { expect, it } from "vitest";
import { callChanges } from "./morning";
import { renderEmail } from "./render";

it("the father's email has the call line but not At a glance, soak or health", () => {
  const d = {
    date: "2026-11-30",
    callLine: "Sell AAA today.",
    changes: ["AAA: the call moved from Hold to Sell"],
    glance: { needs: ["job failed"], running: [], fresh: 1, total: 2 },
    soak: { day: 1, of: 14 },
    news: [],
    health: { ok: true, line: "Everything is running" },
  };
  const father = renderEmail(d, "father");
  expect(father).toContain("Sell AAA today.");
  expect(father).toContain("Since yesterday");
  for (const t of ["At a glance", "job failed", "Soak", "Everything is running"])
    expect(father).not.toContain(t);
  expect(renderEmail(d, "owner")).toContain("At a glance");
});

it("callChanges: only changed verdicts, only followed stocks, only recent", () => {
  const rows = [
    { symbol: "AAA", verdict: "Sell", made_on: "2026-11-29" },
    { symbol: "AAA", verdict: "Hold", made_on: "2026-11-28" },
    { symbol: "BBB", verdict: "Buy", made_on: "2026-11-29" },
    { symbol: "BBB", verdict: "Buy", made_on: "2026-11-28" },
    { symbol: "CCC", verdict: "Sell", made_on: "2026-11-29" },
    { symbol: "CCC", verdict: "Hold", made_on: "2026-11-28" },
    { symbol: "DDD", verdict: "Sell", made_on: "2026-11-20" },
    { symbol: "DDD", verdict: "Hold", made_on: "2026-11-19" },
  ];
  expect(callChanges(rows, new Set(["AAA", "BBB", "DDD"]), "2026-11-27")).toEqual([
    "AAA: the call moved from Hold to Sell",
  ]);
});
