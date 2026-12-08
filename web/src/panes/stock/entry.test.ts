import { describe, expect, it } from "vitest";
import { wideScreenSymbol } from "./meta";

describe("the stock page's entry", () => {
  it("sends a wider screen to the Watchlist tab with the stock", () => {
    expect(wideScreenSymbol("?s=INFY", false)).toBe("INFY");
    expect(wideScreenSymbol("?s=%20INFY%20", false)).toBe("INFY");
  });
  it("keeps a phone, and a page naming no stock, on the page", () => {
    expect(wideScreenSymbol("?s=INFY", true)).toBe("");
    expect(wideScreenSymbol("", false)).toBe("");
  });
});
