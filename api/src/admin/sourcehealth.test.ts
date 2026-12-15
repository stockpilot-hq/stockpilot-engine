// Source health (spec #640, ADR 0030): one row per source per run in the health table (kind `source`), no KV key; the colour rules as a table.
import { AdminOverview, type AdminSource, type SourceRowIn } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { readHealth } from "./healthtable";
import { type SourceRun, sourceColour } from "./sourcehealth";

const run = (at: string, o: Partial<SourceRun> = {}): SourceRun => ({
  at,
  asked: 10,
  answered: 10,
  absent: 0,
  refused: 0,
  changed: null,
  short: false,
  issue: null,
  ...o,
});
const NEWEST_FIRST = (...r: SourceRun[]) => r;
// Wed 16 Dec 2026, 11:00 IST (market hours); Tue 15 Dec was a market day.
const WED_11 = new Date("2026-12-16T05:30:00Z");

const TABLE: [string, Parameters<typeof sourceColour>[0], Date, string, string][] = [
  ["no row yet is unknown", [], WED_11, "nse_archives", "unknown"],
  [
    "a good run today is green",
    [run("2026-12-16T09:00:00+05:30")],
    WED_11,
    "nse_archives",
    "green",
  ],
  [
    "Changed in the latest run is red",
    [
      run("2026-12-16T09:00:00+05:30", { changed: "no column 'CLOSE'" }),
      run("2026-12-15T09:00:00+05:30"),
    ],
    WED_11,
    "nse_archives",
    "red",
  ],
  [
    "a later good run clears an older Changed",
    [run("2026-12-16T09:00:00+05:30"), run("2026-12-15T09:00:00+05:30", { changed: "x" })],
    WED_11,
    "nse_archives",
    "green",
  ],
  [
    "Changed stays red through a later run that proved nothing (every ask Absent)",
    [
      run("2026-12-16T09:00:00+05:30", { answered: 0, absent: 10 }),
      run("2026-12-12T09:00:00+05:30", { changed: "x", asked: 1, answered: 1 }),
    ],
    WED_11,
    "amfi",
    "red",
  ],
  [
    "Changed stays red through a later run that was refused",
    [
      run("2026-12-16T09:00:00+05:30", { answered: 0, refused: 10 }),
      run("2026-12-12T09:00:00+05:30", { changed: "x", asked: 1, answered: 1 }),
    ],
    WED_11,
    "amfi",
    "red",
  ],
  [
    "a daily source quiet for 2 trading days is still green (Mon 14 Dec 09:00 to Wed 11:00 is 50 hours, but the window is 48 weekday hours)",
    [run("2026-12-14T11:30:00+05:30")],
    WED_11,
    "nse_archives",
    "green",
  ],
  [
    "a daily source with no good answer for more than 2 days is red",
    [run("2026-12-14T09:00:00+05:30")],
    WED_11,
    "nse_archives",
    "red",
  ],
  [
    "a weekend does not count: Friday evening to Monday morning is green",
    [run("2026-12-11T20:00:00+05:30")],
    new Date("2026-12-14T03:30:00Z"),
    "bse",
    "green",
  ],
  [
    "a refused-only run is no good answer",
    [
      run("2026-12-16T09:00:00+05:30", { answered: 0, refused: 10 }),
      run("2026-12-14T09:00:00+05:30"),
    ],
    WED_11,
    "nse_archives",
    "red",
  ],
  [
    "an all-Absent run (a holiday) is a good answer",
    [run("2026-12-16T09:00:00+05:30", { answered: 0, absent: 10 })],
    WED_11,
    "amfi",
    "green",
  ],
  [
    "a quote source quiet for 30 market minutes is red",
    [run("2026-12-16T10:00:00+05:30")],
    WED_11,
    "yahoo",
    "red",
  ],
  [
    "a quote source quiet for 20 market minutes is green",
    [run("2026-12-16T10:40:00+05:30")],
    WED_11,
    "yahoo",
    "green",
  ],
  [
    "a quote source last answered at Tuesday's close is green on Wednesday before the market opens",
    [run("2026-12-15T15:20:00+05:30")],
    new Date("2026-12-16T03:00:00Z"),
    "news_feeds",
    "green",
  ],
  [
    "the raw store is red after two runs with no good answer",
    [
      run("2026-12-16T09:00:00+05:30", { answered: 0, refused: 1, asked: 1 }),
      run("2026-12-15T09:00:00+05:30", { answered: 0, refused: 1, asked: 1 }),
    ],
    WED_11,
    "raw_store",
    "red",
  ],
  [
    "the raw store is not red after one run with no good answer",
    [
      run("2026-12-16T09:00:00+05:30", { answered: 0, refused: 1, asked: 1 }),
      run("2026-12-15T09:00:00+05:30"),
    ],
    WED_11,
    "raw_store",
    "green",
  ],
  [
    "coverage under a Job's threshold is amber",
    [run("2026-12-16T09:00:00+05:30", { short: true, answered: 7, refused: 3 })],
    WED_11,
    "nse_api",
    "amber",
  ],
  [
    "refusals on 2 of the last 7 days are amber",
    [
      run("2026-12-16T09:00:00+05:30"),
      run("2026-12-15T09:00:00+05:30", { refused: 1, answered: 9 }),
      run("2026-12-12T09:00:00+05:30", { refused: 2, answered: 8 }),
    ],
    WED_11,
    "nse_api",
    "amber",
  ],
  [
    "refusals on one day only are green",
    [
      run("2026-12-16T09:00:00+05:30"),
      run("2026-12-15T09:00:00+05:30", { refused: 1, answered: 9 }),
      run("2026-12-15T10:00:00+05:30", { refused: 1, answered: 9 }),
    ],
    WED_11,
    "nse_api",
    "green",
  ],
  [
    "red beats amber",
    [run("2026-12-16T09:00:00+05:30", { changed: "x", short: true })],
    WED_11,
    "nse_api",
    "red",
  ],
];

it.each(TABLE)("colour: %s", (_name, runs, now, source, colour) => {
  expect(sourceColour(NEWEST_FIRST(...runs), now, source as never).colour).toBe(colour);
});

const row = (o: Partial<SourceRowIn> = {}): SourceRowIn => ({
  source: "bse",
  asked: 4,
  answered: 3,
  absent: 1,
  refused: 0,
  changed: null,
  short: false,
  ...o,
});

it("a run's source rows are database rows, one per source, and no KV key", async () => {
  const puts: string[] = [];
  const kv = { get: async () => null, put: async (k: string) => void puts.push(k) };
  const { app, db, signed } = await makeApp({
    env: { CONTROLS: kv, SCREENS: kv } as never,
    now: () => new Date("2026-12-16T05:30:00Z"),
  });
  const r = await signed("POST", "/api/health/sources", {
    rows: [row(), row({ source: "yahoo", changed: "no field 'quoteResponse'" })],
  });
  expect(r.status).toBe(200);
  expect(puts).toEqual([]);
  const n = await db.prepare("select count(*) as n from run_health where kind = 'source'").first();
  expect((n as { n: number }).n).toBe(2);
  expect((await readHealth({ d1: db }, "yahoo", "source"))?.status).toBe("red");
  expect((await readHealth({ d1: db }, "bse", "source"))?.status).toBe("ok");
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  const yahoo = o.sources.find((s: AdminSource) => s.source === "yahoo");
  expect(yahoo).toMatchObject({ colour: "red", changed: { what: "no field 'quoteResponse'" } });
  expect(o.sources.find((s: AdminSource) => s.source === "bse")).toMatchObject({
    colour: "green",
    today: { asked: 4, answered: 4, share: 1 },
  });
  expect(o.sources.map((s: AdminSource) => s.source)).toHaveLength(7);
  expect(o.sources.find((s: AdminSource) => s.source === "amfi")?.colour).toBe("unknown");
});

it("a bad body is refused and writes nothing", async () => {
  const { signed, db } = await makeApp();
  expect(
    (await signed("POST", "/api/health/sources", { rows: [{ source: "nowhere" }] })).status,
  ).toBe(400);
  expect(
    ((await db.prepare("select count(*) as n from run_health").first()) as { n: number }).n,
  ).toBe(0);
});

it("a Changed source keeps its issue number across runs, and a good run clears it", async () => {
  let t = new Date("2026-12-16T04:00:00Z");
  const { app, signed } = await makeApp({ now: () => t });
  await signed("POST", "/api/health/sources", { rows: [row({ changed: "x", issue: 42 })] });
  t = new Date("2026-12-16T05:00:00Z");
  await signed("POST", "/api/health/sources", { rows: [row({ changed: "x" })] });
  const o1 = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o1.sources.find((s: AdminSource) => s.source === "bse")?.issue).toBe(42);
  t = new Date("2026-12-16T05:20:00Z");
  await signed("POST", "/api/health/sources", { rows: [row()] });
  const o2 = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o2.sources.find((s: AdminSource) => s.source === "bse")).toMatchObject({
    colour: "green",
    issue: null,
  });
});

it("a Changed source stays red with its issue link through a later run that proved nothing", async () => {
  let t = new Date("2026-12-12T04:00:00Z");
  const { app, signed } = await makeApp({ now: () => t });
  await signed("POST", "/api/health/sources", {
    rows: [row({ asked: 1, answered: 1, absent: 0, changed: "x", issue: 42 })],
  });
  t = new Date("2026-12-14T04:00:00Z");
  await signed("POST", "/api/health/sources", { rows: [row({ answered: 0, absent: 4 })] });
  t = new Date("2026-12-14T05:00:00Z");
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o.sources.find((s: AdminSource) => s.source === "bse")).toMatchObject({
    colour: "red",
    issue: 42,
  });
  await signed("POST", "/api/health/sources", { rows: [row({ answered: 0, absent: 4 })] });
  const o2 = AdminOverview.parse(await (await app.request("/api/admin")).json());
  expect(o2.sources.find((s: AdminSource) => s.source === "bse")?.issue).toBe(42);
});

it("refusals are counted by day over the last 7 days", async () => {
  let t = new Date("2026-12-14T05:00:00Z");
  const { app, signed } = await makeApp({ now: () => t });
  await signed("POST", "/api/health/sources", { rows: [row({ refused: 2 })] });
  t = new Date("2026-12-16T05:00:00Z");
  await signed("POST", "/api/health/sources", { rows: [row({ refused: 1 })] });
  const o = AdminOverview.parse(await (await app.request("/api/admin")).json());
  const days = o.sources.find((s: AdminSource) => s.source === "bse")?.refusals ?? [];
  expect(days).toHaveLength(7);
  expect(days.at(-1)).toEqual({ day: "2026-12-16", refused: 1 });
  expect(days.find((d: { day: string }) => d.day === "2026-12-14")?.refused).toBe(2);
});
