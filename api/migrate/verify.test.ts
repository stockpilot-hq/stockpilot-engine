import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./discover";
import { firstErrors, parseChecks, refusal, resolveJobs, verdict } from "./verify";

const yml = readFileSync(join(repoRoot, ".github/workflows/verify.yml"), "utf8");

describe("parseChecks", () => {
  it("reads the trailer in order, once each, across messages", () => {
    expect(
      parseChecks(["feat: x\n\nChecks: history funds", "fix\nchecks: Funds, news\nNext: nothing"]),
    ).toEqual(["history", "funds", "news"]);
  });
  it("finds nothing when there is no trailer", () => {
    expect(parseChecks(["feat: x (#1)\n\nNext: nothing"])).toEqual([]);
  });
});

describe("resolveJobs", () => {
  it("never dispatches the move workflow from a trailer", () => {
    expect(resolveJobs(["move", "history"], ["move.yml", "history.yml"])).toEqual({
      jobs: ["history"],
      unknown: ["move"],
    });
  });
  it("never dispatches ci, promote, verify or _job, and reports unknown names", () => {
    const r = resolveJobs(
      ["history", "ci", "nope", "verify"],
      ["history.yml", "ci.yml", "verify.yml"],
    );
    expect(r.jobs).toEqual(["history"]);
    expect(r.unknown).toEqual(["ci", "nope", "verify"]);
  });
});

describe("refusal and errors", () => {
  it("sees a Worker refusal in a log", () => {
    expect(refusal("run\n2026-11-28T00:00:00.1Z refused: lock held by x\nexit 0")).toBe(
      "refused: lock held by x",
    );
    expect(refusal("all fine")).toBeNull();
  });
  it("keeps the first error lines, timestamps stripped", () => {
    const log =
      "job\tstep\t2026-11-28T00:00:00.1Z ok\njob\tstep\t2026-11-28T00:00:01.1Z Error: boom\nx failed a\ny failed b\nz failed c";
    expect(firstErrors(log, 2)).toBe("Error: boom | x failed a");
  });
});

describe("verdict", () => {
  const ok = { job: "history", conclusion: "success", log: "done" };
  it("succeeds when every Job ran", () =>
    expect(verdict({ jobs: ["history"], unknown: [], results: [ok] }).state).toBe("success"));
  it("succeeds with nothing to run", () =>
    expect(verdict({ jobs: [], unknown: [], results: [] }).state).toBe("success"));
  it("reports a refusal as skipped (pending, never red), even at exit 0", () => {
    const v = verdict({
      jobs: ["history"],
      unknown: [],
      results: [{ ...ok, log: "refused: duplicate" }],
    });
    expect(v.state).toBe("pending");
    expect(v.description).toContain("skipped history");
  });
  it("a real failure wins over an earlier skip", () => {
    const v = verdict({
      jobs: ["history", "funds"],
      unknown: [],
      results: [
        { ...ok, log: "refused: budget" },
        { job: "funds", conclusion: "failure", log: "Error: boom" },
      ],
    });
    expect(v.state).toBe("failure");
  });
  it("fails with the first errors", () => {
    const v = verdict({
      jobs: ["funds"],
      unknown: [],
      results: [{ job: "funds", conclusion: "failure", log: "Error: boom" }],
    });
    expect(v).toEqual({ state: "failure", description: "funds failure: Error: boom" });
  });
  it("stays pending and says so while the database refuses writes", () => {
    const v = verdict({ jobs: ["history"], unknown: [], results: [], writesClosed: true });
    expect(v.state).toBe("pending");
    expect(v.description).toContain("refuses writes");
  });
  it("keeps the description within 140 characters", () =>
    expect(
      verdict({
        jobs: ["a"],
        unknown: [],
        results: [{ job: "a", conclusion: "failure", log: `Error: ${"x".repeat(400)}` }],
      }).description.length,
    ).toBeLessThanOrEqual(140));
});

describe("verify.yml", () => {
  it("starts after promote finishes and can be run by hand for a sha", () => {
    expect(yml).toContain("workflow_run");
    expect(yml).toContain("workflows: [promote]");
    expect(yml).toContain("workflow_dispatch");
  });
  it("may write statuses and dispatch Jobs, nothing more", () => {
    expect(yml).toContain("statuses: write");
    expect(yml).toContain("actions: write");
    expect(yml).not.toMatch(/contents:\s*write/);
  });
  it("runs the verify script against the merged commit", () =>
    expect(yml).toContain("migrate/verify.ts run"));
});
