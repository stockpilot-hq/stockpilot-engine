import { describe, expect, it } from "vitest";
import { verdictOf } from "./stockbits";

describe("verdictOf", () => {
  it("keeps the portfolio rule's Trim apart from the call's Weak: they ask for different things", () => {
    expect(verdictOf("Trim")).not.toBe(verdictOf("Weak"));
  });
  it("maps every contract verdict to a chip group; no view has none", () => {
    const v = ["Sell", "Weak", "Hold", "Watch", "Buy", "Trim", "No view yet", null].map(verdictOf);
    expect(v).toEqual(["sell", "weak", "keep", "watch", "buy", "trim", null, null]);
  });
});
