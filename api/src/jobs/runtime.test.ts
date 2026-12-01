// The Job runtime: one run per kind, subject and day; one lock per kind; a lock nobody renewed is taken over; a failed
// step inside a Job retries with backoff and then gives up. (Ported from the deleted checks/C-114-1.)
import { expect, it } from "vitest";
import { jobKey, withRetry } from "./runtime";
import { jobsApp } from "./testkit";

it("the key is kind, subject and day", () => {
  expect(jobKey("calendar", "all", "2026-11-27")).toBe("calendar|all|2026-11-27");
});

it("a second identical Job is refused, while it runs and after it is done", async () => {
  const t = await jobsApp();
  expect((await t.begin({ kind: "calendar", run_id: "r1" })).status).toBe(200);
  const again = await t.begin({ kind: "calendar", run_id: "r2" });
  expect(again.status).toBe(409);
  expect(((await again.json()) as { error: string }).error).toContain("duplicate");
  expect((await t.end("r1", "done")).status).toBe(200);
  expect((await t.begin({ kind: "calendar", run_id: "r3" })).status).toBe(409);
  expect(await t.count("job_runs")).toBe(1);
});

it("one lock is held per kind, and other kinds run beside it", async () => {
  const t = await jobsApp();
  expect((await t.begin({ kind: "news_collect", subject: "a", run_id: "n1" })).status).toBe(200);
  const second = await t.begin({ kind: "news_collect", subject: "b", run_id: "n2" });
  expect(second.status).toBe(423);
  expect(((await second.json()) as { error: string }).error).toContain("locked");
  expect((await t.begin({ kind: "ping", run_id: "p1" })).status).toBe(200);
  await t.end("n1", "done"); // finishing the first frees the lock
  expect((await t.begin({ kind: "news_collect", subject: "b", run_id: "n2" })).status).toBe(200);
});

it("a lock nobody renewed for two hours is taken over", async () => {
  let now = new Date("2026-11-27T05:00:00Z");
  const t = await jobsApp({ now: () => now });
  await t.begin({ kind: "news_collect", subject: "a", run_id: "n1" });
  now = new Date("2026-11-27T07:30:00Z");
  expect((await t.begin({ kind: "news_collect", subject: "b", run_id: "n2" })).status).toBe(200);
});

it("a failed step inside a Job retries with backoff and then gives up", async () => {
  const waits: number[] = [];
  let calls = 0;
  const out = await withRetry(
    async () => {
      calls++;
      if (calls < 3) throw new Error("flaky");
      return "ok";
    },
    { attempts: 4, baseMs: 1000, sleep: async (ms) => void waits.push(ms) },
  );
  expect(out).toBe("ok");
  expect(waits).toEqual([1000, 2000]);
  await expect(
    withRetry(
      async () => {
        throw new Error("always");
      },
      { attempts: 3, baseMs: 10, sleep: async () => {} },
    ),
  ).rejects.toThrow("always");
});
