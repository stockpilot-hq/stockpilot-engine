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

it("the Worker owns the market-hours runs: GitHub's schedule lines are gone (#549)", () => {
  expect(WORKER_OWNS_MARKET_HOURS).toBe(true);
});

/** Every firing of a Cloudflare cron string (minute and hour fields: star, step, list, range) on one UTC day, as "HH:MM". */
function firings(cron: string): string[] {
  const field = (spec: string, max: number): number[] =>
    spec === "*"
      ? Array.from({ length: max }, (_, i) => i)
      : spec.startsWith("*/")
        ? Array.from({ length: max }, (_, i) => i).filter((i) => i % Number(spec.slice(2)) === 0)
        : spec.split(",").flatMap((part) => {
            const [a = 0, b = a] = part.split("-").map(Number);
            return Array.from({ length: b - a + 1 }, (_, i) => a + i);
          });
  const [min = "*", hour = "*"] = cron.split(" ");
  return field(hour, 24).flatMap((h) =>
    field(min, 60).map((m) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`),
  );
}

async function dispatchedOn(group: string, day: string) {
  const github = fakeGithub();
  for (const hhmm of firings(cronOf(group))) {
    await runScheduled({ cron: cronOf(group), scheduledTime: at(`${day}T${hhmm}:00Z`) }, github);
  }
  return github.dispatched.map((d) => d.inputs?.scheduled?.slice(11, 16));
}

it("on a weekday the Worker dispatches news and quotes every 15 minutes through market hours", async () => {
  const news = await dispatchedOn("news", "2026-12-08"); // Tuesday
  expect(news).toHaveLength(24);
  expect(news[0]).toBe("04:00"); // 09:30 IST
  expect(news.at(-1)).toBe("09:45"); // 15:15 IST
  const quotes = await dispatchedOn("quotes", "2026-12-08");
  expect(quotes).toHaveLength(24);
  expect(quotes[0]).toBe("04:05"); // 09:35 IST
  expect(quotes.at(-1)).toBe("09:50"); // 15:20 IST
});

it("on a weekend the Worker dispatches no news or quotes run", async () => {
  for (const day of ["2026-12-12", "2026-12-13"]) {
    expect(await dispatchedOn("news", day)).toEqual([]);
    expect(await dispatchedOn("quotes", day)).toEqual([]);
  }
});

it("a firing outside market hours dispatches nothing, with the flag as shipped", async () => {
  for (const g of ["news", "quotes"]) {
    for (const utc of ["2026-12-08T02:00:00Z", "2026-12-08T10:01:00Z", "2026-12-08T11:00:00Z"]) {
      expect(await fire(g, utc)).toEqual([]);
    }
  }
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
