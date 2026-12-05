// C-399-1: the daily budget ledger (config/daily-budget.json) plans at most half of each free D1 and KV limit, and has a row for
// every registered Job and every Worker route (ADR 0026, #399).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  dailyTotals,
  FREE_LIMITS,
  type Ledger,
  ledgerProblems,
} from "../tools/budget-ledger/ledger";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ledger = JSON.parse(read("config/daily-budget.json")) as Ledger;
const registered = Object.keys(JSON.parse(read("config/jobs.json")) as object);

// The Worker's person-facing GET routes, read from the route files the way the Worker registers them.
const PERSON_ROUTE =
  /app\.get\(\s*["`]([^"`]+)["`]\s*,\s*(?:ctx\.guard\.person\b|person\b|ownerOnly\(ctx\))/g;
function workerRoutes(): string[] {
  const found = new Set<string>();
  for (const d of readdirSync(new URL("../api/src/", import.meta.url), { withFileTypes: true }))
    if (d.isDirectory())
      try {
        for (const m of read(`api/src/${d.name}/routes.ts`).matchAll(PERSON_ROUTE))
          if (m[1]?.startsWith("/api") || m[1]?.startsWith("/kite")) found.add(m[1]);
      } catch {
        // a folder with no routes file
      }
  return [...found];
}

const clone = () => structuredClone(ledger);

describe("the current ledger", () => {
  it("passes", () => {
    expect(workerRoutes().length).toBeGreaterThan(10);
    expect(ledgerProblems(ledger, registered, workerRoutes())).toEqual([]);
  });

  it("plans D1 and KV use, each under half its free limit", () => {
    const t = dailyTotals(ledger);
    expect(t.d1_reads).toBeGreaterThan(0);
    expect(t.d1_writes).toBeGreaterThan(0);
    expect(t.kv_writes).toBeGreaterThan(0);
    for (const k of Object.keys(FREE_LIMITS) as (keyof typeof t)[])
      expect(t[k], k).toBeLessThanOrEqual(FREE_LIMITS[k] / 2);
  });
});

describe("the check fails", () => {
  it("on an entry that passes 50% of a free limit", () => {
    const l = clone();
    l.actions.synthetic = { per_day: 1, kv_writes: 501 };
    expect(ledgerProblems(l, registered, [])).toEqual([expect.stringContaining("kv_writes")]);
  });

  it("on a missing Job row", () => {
    const l = clone();
    delete l.jobs.rank;
    expect(ledgerProblems(l, registered, [])).toEqual([expect.stringContaining('Job "rank"')]);
  });

  it("on a missing route row", () => {
    expect(ledgerProblems(ledger, registered, ["/api/new-route"])).toEqual([
      expect.stringContaining("/api/new-route"),
    ]);
  });
});
