import { describe, expect, it } from "vitest";
import { verdictOf } from "./stockbits";

describe("verdictOf", () => {
  it("maps every contract verdict to a chip group; no view has none", () => {
    const v = ["Sell", "Weak", "Hold", "Watch", "Buy", "Trim", "No view yet", null].map(verdictOf);
    expect(v).toEqual(["sell", "weak", "keep", "watch", "buy", "weak", null, null]);
  });
});
