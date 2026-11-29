import { callChange } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { changeLine } from "./changed";

const call = (verdict: "Hold" | "Sell", chance: number | null, made_on = "2026-11-28") => ({
  made_on,
  verdict,
  chance,
});

describe("what changed in a call", () => {
  it("says the word and the chance when both moved", () => {
    const c = callChange(call("Hold", 0.44, "2026-11-21"), call("Sell", 0.34));
    expect(c && changeLine(c)).toBe("Hold→Sell · 44→34%");
  });
  it("marks a chance that moved five points, not four", () => {
    expect(callChange(call("Hold", 0.5), call("Hold", 0.55))).not.toBeNull();
    expect(callChange(call("Hold", 0.5), call("Hold", 0.54))).toBeNull();
  });
  it("marks nothing for a first call", () => {
    expect(callChange(null, call("Sell", 0.3))).toBeNull();
  });
});
