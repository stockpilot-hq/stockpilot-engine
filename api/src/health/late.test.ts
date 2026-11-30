import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { fakeGithub } from "../../../adapters/src/github";
import { memoryKv, writeHealth } from "../controls/controls";
import { makeApp } from "../testkit";
import { JOB_SCHEDULES, lateJobs, raiseLateJobs } from "./late";

// Tue 1 Dec 2026, 12:00 UTC. A daily 01:00 UTC Job should have run today; a 15:30 UTC trading-day Job, on Mon.
const NOW = () => new Date("2026-12-01T12:00:00Z");
const c = () => ({ d1: undefined as never, env: { CONTROLS: memoryKv() } as never, now: NOW });
const ok = (at: string) => ({ status: "ok" as const, rows: 1, at });

it("an old run is late and a fresh one is not (fixture of old and fresh runs)", async () => {
  const ctx = c();
  await writeHealth(ctx, "usprices", ok("2026-12-01T06:40:00+05:30")); // ran 01:10 UTC today: fresh
  await writeHealth(ctx, "dividends", ok("2026-11-29T06:50:00+05:30")); // two days old: late
  await writeHealth(ctx, "history", ok("2026-11-30T21:10:00+05:30")); // Mon 15:40 UTC: fresh
  await writeHealth(ctx, "fundholdings", ok("2026-11-29T10:10:00+05:30")); // Sun 04:40 UTC: fresh
  const late = await lateJobs(ctx);
  const names = late.map((l) => l.job);
  expect(names).toContain("dividends");
  expect(names).not.toContain("usprices");
  expect(names).not.toContain("history");
  expect(names).not.toContain("fundholdings");
  expect(late.find((l) => l.job === "dividends")?.last).toBe("2026-11-29T06:50:00+05:30");
});

it("a weekday Job is not late over a weekend, and a Job never reported is late with no last run", async () => {
  const ctx = { ...c(), now: () => new Date("2026-11-29T12:00:00Z") }; // Sunday
  await writeHealth(ctx, "history", ok("2026-11-27T21:10:00+05:30")); // Fri 15:40 UTC
  const late = await lateJobs(ctx);
  expect(late.map((l) => l.job)).not.toContain("history");
  expect(late.find((l) => l.job === "calendar")?.last).toBeNull();
});

it("news is late after a few hours of silence", async () => {
  const ctx = c();
  await writeHealth(ctx, "news", ok("2026-12-01T10:00:00+05:30")); // 04:30 UTC, 7.5 h ago
  expect((await lateJobs(ctx)).map((l) => l.job)).toContain("news");
});

it("a late Job is raised once as an engine issue and not again while it is open", async () => {
  const ctx = c();
  await writeHealth(ctx, "dividends", ok("2026-11-29T06:50:00+05:30"));
  const gh = fakeGithub();
  await raiseLateJobs(ctx, gh);
  await raiseLateJobs(ctx, gh);
  expect(gh.issues).toHaveLength(1);
  expect(gh.issues[0]).toMatchObject({
    repo: "stockpilot-hq/stockpilot-engine",
    labels: ["job-late"],
  });
  expect(gh.issues[0]?.title).toBe("Job dividends missed its run");
  // a Job that never reported yet is shown on Admin but raises nothing
  expect(gh.issues.some((i) => i.title.includes("calendar"))).toBe(false);
});

it("no Job workflow has a cron: Jobs start by hand until launch (#297)", () => {
  for (const job of Object.keys(JOB_SCHEDULES)) {
    const yml = readFileSync(
      new URL(`../../../.github/workflows/${job}.yml`, import.meta.url),
      "utf8",
    );
    expect(yml).not.toMatch(/^\s*schedule:/m);
    expect(yml).not.toContain("cron:");
  }
});

it("Admin lists a late Job under what needs you", async () => {
  const kv = memoryKv();
  const t = await makeApp({ now: NOW, env: { CONTROLS: kv } as never });
  await writeHealth(
    { d1: t.db, env: { CONTROLS: kv }, now: NOW } as never,
    "dividends",
    ok("2026-11-29T06:50:00+05:30"),
  );
  const body = (await (await t.app.request("/api/admin")).json()) as {
    needs_you: { id: string; kind: string }[];
  };
  expect(body.needs_you.find((n) => n.id === "late-dividends")?.kind).toBe("late");
});
