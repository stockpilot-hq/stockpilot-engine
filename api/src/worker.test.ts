import { expect, it, vi } from "vitest";

// The generated registry only exists after a build; the Worker's shape does not depend on it.
vi.mock("./generated/registry", () => ({
  registry: { areas: [], migrations: [] },
  version: "test",
}));

// v3.2 #297: the Worker answers requests and does nothing on a timer or a queue.
it("the Worker has a fetch handler and no cron or queue handler", async () => {
  const { default: worker } = await import("./worker");
  expect(Object.keys(worker)).toEqual(["fetch"]);
});
