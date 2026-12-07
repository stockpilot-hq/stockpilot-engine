// The run pointer names the run of the newest publish, and, per screen, the run that holds its content now: a publish writes only the
// screens that changed (#502), so an unchanged screen is still at an older run's address.
import { describe, expect, it } from "vitest";
import { RunPointer, screenRun } from "./screens";

describe("screenRun", () => {
  it("is the run the pointer lists for that screen", () => {
    const p = RunPointer.parse({ run: "r2", screens: { ideas: "r2", market: "r1" } });
    expect(screenRun(p, "market")).toBe("r1");
    expect(screenRun(p, "ideas")).toBe("r2");
  });

  it("is the pointer's own run for a screen it does not list, and for an older pointer with no list", () => {
    expect(screenRun(RunPointer.parse({ run: "r2", screens: { market: "r1" } }), "today")).toBe(
      "r2",
    );
    expect(screenRun(RunPointer.parse({ run: "r9" }), "market")).toBe("r9");
  });
});
