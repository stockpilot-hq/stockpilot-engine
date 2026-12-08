import { expect, it, vi } from "vitest";

// The generated registry only exists after a build; the Worker's shape does not depend on it.
vi.mock("./generated/registry", () => ({
  registry: { areas: [], migrations: [] },
  version: "test",
}));

// v4 #518: the Worker answers requests, and its cron only dispatches GitHub runs (cron.ts, ADR 0018). There is no queue.
it("the Worker has a fetch and a scheduled handler and no queue handler", async () => {
  const { default: worker } = await import("./worker");
  expect(Object.keys(worker)).toEqual(["fetch", "scheduled"]);
});
