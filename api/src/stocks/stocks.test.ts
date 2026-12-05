import { unexplainedMove } from "@stockpilot/contract";
import { expect, it } from "vitest";

it("a move over 40% with no corporate action is flagged; an explained one is not", () => {
  const rows = [
    { date: "2026-01-01", close: 100 },
    { date: "2026-01-02", close: 101 },
    { date: "2026-01-03", close: 50 },
  ];
  expect(unexplainedMove(rows)).toEqual({ date: "2026-01-03", from: 101, to: 50 });
  expect(unexplainedMove(rows, new Set(["2026-01-03"]))).toBeNull();
  expect(unexplainedMove(rows.slice(0, 2))).toBeNull();
});
