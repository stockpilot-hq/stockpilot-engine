import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { fakeGithub } from "../../adapters/src/github";
import { ENGINE_REPO } from "./dispatch";

// The generated registry only exists after a build; the cron table does not depend on it.
vi.mock("./generated/registry", () => ({
  registry: { areas: [], migrations: [] },
  version: "test",
}));

import {
  inMarketHours,
  inResultsSeason,
  runScheduled,
  SCHEDULE,
  WORKER_OWNS_MARKET_HOURS,
} from "./cron";

const at = (iso: string) => Date.parse(iso); // iso in UTC
const cronOf = (group: string) => SCHEDULE.find((e) => e.group === group)?.cron ?? "";

async function fire(group: string, utc: string, opts?: { ownsMarketHours?: boolean }) {
  const github = fakeGithub();
  await runScheduled({ cron: cronOf(group), scheduledTime: at(utc) }, github, opts);
  return github.dispatched;
}

it("the Worker owns no market-hours run until the flag is flipped", () => {
  expect(WORKER_OWNS_MARKET_HOURS).toBe(false);
});

it("dispatches the morning workflow daily, with its scheduled time as an input", async () => {
  expect(await fire("morning", "2026-12-08T02:10:00Z")).toEqual([
    {
      repo: ENGINE_REPO,
      workflow: "morning.yml",
      ref: "main",
      inputs: { scheduled: "2026-12-08T02:10:00.000Z" },
    },
  ]);
});

it("dispatches the weekly workflow on a Saturday (IST) and not on other days", async () => {
  expect((await fire("weekly", "2026-12-12T00:30:00Z")).map((d) => d.workflow)).toEqual([
    "weekly.yml",
  ]);
  expect(await fire("weekly", "2026-12-13T00:30:00Z")).toEqual([]);
});

it("runs results daily in a results season and weekly (Saturday) otherwise", async () => {
  expect(inResultsSeason(new Date("2026-05-12T06:00:00Z"))).toBe(true);
  expect(inResultsSeason(new Date("2026-03-20T06:00:00Z"))).toBe(false);
  expect((await fire("results", "2026-11-03T11:30:00Z")).map((d) => d.workflow)).toEqual([
    "results.yml",
  ]); // Tuesday, in season
  expect(await fire("results", "2026-12-08T11:30:00Z")).toEqual([]); // Tuesday, off season
  expect((await fire("results", "2026-12-12T11:30:00Z")).map((d) => d.workflow)).toEqual([
    "results.yml",
  ]); // Saturday, off season
});

it("the results run is after the 15:30 IST close, so it sees the day's filings (story 16)", () => {
  const [minute = 0, hour = 0] = cronOf("results").split(" ").map(Number);
  const ist = (hour * 60 + minute + 330) % 1440;
  expect(ist).toBeGreaterThan(15 * 60 + 30);
});

it("market hours are 09:30 to 15:30 IST, Monday to Friday", () => {
  expect(inMarketHours(new Date("2026-12-08T04:00:00Z"))).toBe(true); // Tue 09:30 IST
  expect(inMarketHours(new Date("2026-12-08T03:59:00Z"))).toBe(false); // 09:29
  expect(inMarketHours(new Date("2026-12-08T10:00:00Z"))).toBe(true); // 15:30
  expect(inMarketHours(new Date("2026-12-08T10:01:00Z"))).toBe(false);
  expect(inMarketHours(new Date("2026-12-12T05:00:00Z"))).toBe(false); // Saturday
});

it("news and quotes are dispatched only in market hours, once the Worker owns them", async () => {
  const on = { ownsMarketHours: true };
  expect((await fire("news", "2026-12-08T05:00:00Z", on)).map((d) => d.workflow)).toEqual([
    "news.yml",
  ]);
  expect((await fire("quotes", "2026-12-08T05:05:00Z", on)).map((d) => d.workflow)).toEqual([
    "quotes.yml",
  ]);
  for (const g of ["news", "quotes"]) {
    expect(await fire(g, "2026-12-08T11:00:00Z", on)).toEqual([]); // 16:30 IST
    expect(await fire(g, "2026-12-08T02:00:00Z", on)).toEqual([]); // 07:30 IST
    expect(await fire(g, "2026-12-12T05:00:00Z", on)).toEqual([]); // Saturday
  }
});

it("news and quotes are never dispatched while GitHub's schedule still owns them", async () => {
  expect(await fire("news", "2026-12-08T05:00:00Z")).toEqual([]);
  expect(await fire("quotes", "2026-12-08T05:05:00Z")).toEqual([]);
});

it("an unknown cron dispatches nothing", async () => {
  const github = fakeGithub();
  await runScheduled({ cron: "1 2 3 4 5", scheduledTime: at("2026-12-08T05:00:00Z") }, github);
  expect(github.dispatched).toEqual([]);
});

it("a refused dispatch reaches Cloudflare's log", async () => {
  await expect(
    runScheduled(
      { cron: cronOf("morning"), scheduledTime: at("2026-12-08T02:10:00Z") },
      fakeGithub({ failDispatch: () => true }),
    ),
  ).rejects.toThrow();
});

it("the production wrangler config carries exactly the schedule's cron triggers, at most 5", () => {
  const crons = [...new Set(SCHEDULE.map((e) => e.cron))].sort();
  expect(crons.length).toBeLessThanOrEqual(5);
  const text = readFileSync(new URL("../../wrangler.account2.toml", import.meta.url), "utf8");
  const block = /\[triggers\]\s*crons\s*=\s*\[([^\]]*)\]/.exec(text)?.[1] ?? "";
  expect([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(crons);
});
