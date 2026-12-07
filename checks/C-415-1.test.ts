// C-415-1: the production measurement (#415, ADR 0020): a plan of at most 20 requests (cold and warm opens of each tab and the pane),
// one analytics look, and a verdict that fails on a budget overrun, a stored screen that is not immutable, or real use outside the ledger.
import { describe, expect, it } from "vitest";
import ledgerJson from "../config/daily-budget.json" with { type: "json" };
import { dailyTotals, type Ledger } from "../tools/budget-ledger/ledger";
import {
  analyticsProblems,
  openPlan,
  parseAnalytics,
  problems,
  summarise,
} from "../tools/measure/measure.mjs";

const plan = openPlan("r7", "stock-42");
const IMMUTABLE = "public, max-age=31536000, immutable";
const sample = (p: { label: string; path: string }, over: object = {}) => ({
  ...p,
  status: 200,
  ms: 40,
  bytes: 1000,
  cacheControl: p.path.includes("/api/screen/") ? IMMUTABLE : "no-cache",
  ...over,
});
const samples = () =>
  plan.map((p) => sample(p, p.label === "pointer warm" ? { status: 304, bytes: 0 } : {}));

describe("openPlan", () => {
  it("opens the pointer, each tab, the pane's shard and the prices overlay, cold then warm, in at most 20 requests", () => {
    expect(plan.length).toBeLessThanOrEqual(20);
    for (const what of [
      "pointer/run",
      "today",
      "watchlist",
      "ideas",
      "market",
      "stock-42",
      "prices",
    ])
      expect(plan.filter((p) => p.path.includes(what)).length, what).toBe(2);
    expect(plan.map((p) => p.path)).toContain("/api/screen/r7/stock-42");
  });
  it("opens a screen the last publish did not rewrite at the run the pointer lists for it (#502)", () => {
    const p = openPlan({ run: "r8", screens: { market: "r7", "stock-42": "r5" } }, "stock-42").map(
      (s) => s.path,
    );
    expect(p).toContain("/api/screen/r7/market");
    expect(p).toContain("/api/screen/r5/stock-42");
    expect(p).toContain("/api/screen/r8/today");
  });
  it("refuses a shard that is not a stock shard name, before any request, so the bot cookie never reaches another route", () => {
    for (const bad of ["../x", "../../api/me", "stock-1", "stock-00/../x", "today", ""])
      expect(() => openPlan("r7", bad), bad).toThrow();
  });
  it("calls no owner route and presses nothing", () => {
    expect(plan.map((p) => p.path).join()).not.toMatch(/owner-data|holdings|analyse/);
  });
});

describe("analytics", () => {
  const body = (rows: object) => ({ data: { viewer: { accounts: [rows] } } });
  const a = parseAnalytics(
    body({
      d1Window: [{ sum: { rowsRead: 3, rowsWritten: 1 } }],
      d1Day: [{ sum: { rowsRead: 900, rowsWritten: 400 } }],
      kvWindow: [{ dimensions: { actionType: "read" }, sum: { requests: 12 } }],
      kvDay: [
        { dimensions: { actionType: "read" }, sum: { requests: 80 } },
        { dimensions: { actionType: "write" }, sum: { requests: 40 } },
        { dimensions: { actionType: "list" }, sum: { requests: 5 } },
      ],
    }),
  );
  it("reads D1 rows and KV reads and writes for the window and for the day", () => {
    expect(a).toEqual({
      window: { d1_reads: 3, d1_writes: 1, kv_reads: 12, kv_writes: 0 },
      day: { d1_reads: 900, d1_writes: 400, kv_reads: 80, kv_writes: 40 },
    });
  });
  it("is null when the account is missing", () => {
    expect(parseAnalytics({ data: { viewer: { accounts: [] } } })).toBeNull();
  });
  it("fails when the window used 100 D1 rows or more, or real daily use passes the ledger", () => {
    const totals = dailyTotals(ledgerJson as unknown as Ledger);
    // biome-ignore lint/style/noNonNullAssertion: a is non-null above
    const ok = a!;
    expect(analyticsProblems(ok, totals)).toEqual([]);
    const over = { ...ok, window: { ...ok.window, d1_reads: 100 } };
    expect(analyticsProblems(over, totals).join()).toMatch(/D1 rows/);
    const busy = { ...ok, day: { ...ok.day, kv_writes: totals.kv_writes + 1 } };
    expect(analyticsProblems(busy, totals).join()).toMatch(/kv_writes.*ledger/);
  });
});

describe("problems", () => {
  it("passes a clean run", () => {
    expect(problems(samples())).toEqual([]);
  });
  it("fails on a request that did not answer 200 (or 304 for a warm pointer)", () => {
    const s = samples();
    s[3] = { ...(s[3] as object), status: 500 } as never;
    expect(problems(s).join()).toMatch(/500/);
  });
  it("fails on a stored screen that is not immutable", () => {
    const s = samples().map((x) =>
      x.path.includes("/stock-42") ? { ...x, cacheControl: "no-store" } : x,
    );
    expect(problems(s).join()).toMatch(/immutable/);
  });
  it("fails at 100 requests", () => {
    const many = Array.from({ length: 100 }, () => sample(plan[0] as never));
    expect(problems(many).join()).toMatch(/100 requests/);
  });
});

describe("summarise", () => {
  it("is a table of cold and warm times and sizes with no body in it", () => {
    const t = summarise(samples());
    expect(t).toContain("| today | cold |");
    expect(t).toContain("| today | warm |");
    expect(t).toMatch(/requests: 1[0-9]/);
  });
});
