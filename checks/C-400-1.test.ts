// C-400-1: the live-site check (ADR 0021, #400) fails loudly on a missing bot key, a tab that does not answer, a tab that holds no data,
// and a run pointer that did not move after the morning group reran.
import { describe, expect, it } from "vitest";
import { liveProblems, TABS } from "../tools/live-check/live-check.mjs";

const ok = (n: number) => ({ status: 200, body: { as_of: "2026-12-05", rows: Array(n).fill(1) } });
const KEY = "k".repeat(32);
const answers = () => Object.fromEntries(TABS.map((t) => [t, ok(3)]));

describe("liveProblems", () => {
  it("passes when the pointer names a run and every tab answers with data", () => {
    expect(liveProblems({ botKey: KEY, pointer: { run: "r2" }, screens: answers() })).toEqual([]);
  });
  it("fails loudly with no bot key", () => {
    expect(liveProblems({ botKey: "", pointer: null, screens: {} })[0]).toMatch(/SP_BOT_KEY/);
  });
  it("fails when there is no run pointer", () => {
    expect(liveProblems({ botKey: KEY, pointer: null, screens: {} })[0]).toMatch(/run pointer/);
  });
  it("fails when a tab does not answer at the pointer's run", () => {
    const screens = { ...answers(), today: { status: 404, body: null } };
    expect(liveProblems({ botKey: KEY, pointer: { run: "r2" }, screens }).join()).toMatch(
      /today.*404/,
    );
  });
  it("fails when a tab answers with an empty screen", () => {
    const screens = { ...answers(), market: { status: 200, body: {} } };
    expect(liveProblems({ botKey: KEY, pointer: { run: "r2" }, screens }).join()).toMatch(
      /market.*no data/,
    );
  });
  it("fails when the pointer still names the old run after a rerun", () => {
    const p = liveProblems({
      botKey: KEY,
      pointer: { run: "r1" },
      screens: answers(),
      previousRun: "r1",
    });
    expect(p.join()).toMatch(/old run/);
  });
  it("passes when the pointer moved past the old run", () => {
    expect(
      liveProblems({ botKey: KEY, pointer: { run: "r2" }, screens: answers(), previousRun: "r1" }),
    ).toEqual([]);
  });
});
