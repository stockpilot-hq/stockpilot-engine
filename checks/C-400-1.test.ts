// C-400-1: the live-site check (ADR 0021, #400, #512) is one "site is up" request. It reads no data, signs in with nothing and
// writes nothing: a merge deploys the Worker and never publishes.
import { describe, expect, it } from "vitest";
import { siteProblems } from "../tools/live-check/live-check.mjs";

describe("siteProblems", () => {
  it("passes when the site answers 200", () => {
    expect(siteProblems({ status: 200 })).toEqual([]);
  });
  it("fails when the site answers with an error", () => {
    expect(siteProblems({ status: 503 }).join()).toMatch(/503/);
  });
  it("fails when the site does not answer at all", () => {
    expect(siteProblems({ status: undefined, error: "fetch failed" }).join()).toMatch(
      /fetch failed/,
    );
  });
});
