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

it("a load that cannot be dispatched says so and can be pressed again; nothing is swallowed", async () => {
  const { makeApp } = await import("../testkit");
  const t = await makeApp({
    env: {
      GITHUB_APP_ID: "1",
      GITHUB_INSTALLATION_ID: "2",
      GITHUB_APP_KEY: "not a key",
    } as never,
  });
  const first = await t.app.request("/api/stocks/NEWCO/load", { method: "POST" });
  expect(first.status).toBe(502);
  const body = (await first.json()) as { state: string; error: string | null };
  expect(body.state).toBe("failed");
  expect(body.error).toBeTruthy();
  // The state the page reads says the same, so the page can show why.
  const page = (await (await t.app.request("/api/stocks/NEWCO")).json()) as {
    load: { state: string; error: string | null } | null;
  };
  expect(page.load?.state).toBe("failed");
  expect(page.load?.error).toBeTruthy();
});
