// C-400-1: the live-site check (ADR 0021, #400) fails loudly on a missing bot key, a tab that does not answer, a tab that holds no data,
// and a run pointer that did not move after the morning group reran.
import { describe, expect, it } from "vitest";
import { ANALYSE_FIXTURE, liveProblems, TABS } from "../tools/live-check/live-check.mjs";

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

// #448: the check presses Analyse once on a fixture stock and waits for the answer to reach the stock's overlay: the Worker's dispatch,
// the workflow, the Job and the overlay write, end to end.
describe("liveProblems: Analyse", () => {
  const PRESSED = Date.parse("2026-12-07T10:00:00+05:30");
  const answered = (stored_at: string) => ({
    status: 200,
    body: { symbol: ANALYSE_FIXTURE, call: "watch", chance_pct: 50, stored_at },
  });
  const run = (analyse: object) =>
    liveProblems({
      botKey: KEY,
      pointer: { run: "r2" },
      screens: answers(),
      analyse: { pressedAt: PRESSED, press: { status: 202 }, ...analyse },
    });

  it("passes when the press is accepted and an answer stored after it reaches the overlay", () => {
    expect(run({ overlay: answered("2026-12-07T10:04:00+05:30") })).toEqual([]);
  });
  it("names a fixture stock, not a held one", () => {
    expect(ANALYSE_FIXTURE).toBe("ARTX");
  });
  it("fails when the press is refused", () => {
    expect(run({ press: { status: 503 }, overlay: null }).join()).toMatch(/Analyse.*503/);
  });
  it("fails when no overlay arrives", () => {
    expect(run({ overlay: null }).join()).toMatch(/Analyse.*no answer/);
  });
  it("fails when the overlay is older than the press", () => {
    expect(run({ overlay: answered("2026-12-06T10:04:00+05:30") }).join()).toMatch(
      /Analyse.*no answer/,
    );
  });
  it("fails when the overlay holds no call", () => {
    const overlay = { status: 200, body: { stored_at: "2026-12-07T10:04:00+05:30" } };
    expect(run({ overlay }).join()).toMatch(/Analyse.*no call/);
  });
  it("is skipped when the check does not press", () => {
    expect(liveProblems({ botKey: KEY, pointer: { run: "r2" }, screens: answers() })).toEqual([]);
  });
});
