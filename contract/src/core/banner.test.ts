import { describe, expect, it } from "vitest";
import { bannerKey, isBannered, LIVE_SCREENS } from "./flags";

describe("banner flags", () => {
  it("starts every screen bannered except the four tabs, the stock pane and the owner's own", () => {
    for (const s of LIVE_SCREENS) expect(isBannered({}, s)).toBe(false);
    for (const s of ["portfolio", "funds", "record", "itr"]) expect(isBannered({}, s)).toBe(true);
    expect(isBannered({}, "admin")).toBe(false);
  });
  it("lets an explicit row win either way", () => {
    expect(isBannered({ [bannerKey("funds")]: false }, "funds")).toBe(false);
    expect(isBannered({ [bannerKey("today")]: true }, "today")).toBe(true);
  });
  it("bannering a section leaves the rest of the screen alone", () => {
    const f = { [bannerKey("today", "market")]: true };
    expect(isBannered(f, "today", "market")).toBe(true);
    expect(isBannered(f, "today", "calls")).toBe(false);
    expect(isBannered(f, "today")).toBe(false);
  });
  it("a bannered screen bannered whole hides its sections too", () => {
    expect(isBannered({}, "funds", "overlap")).toBe(true);
  });
  it("Portfolio's analysis and tax start bannered once the owner opens the screen; the stock pane parks its unbuilt sections", () => {
    const open = { [bannerKey("portfolio")]: false };
    expect(isBannered(open, "portfolio", "analysis")).toBe(true);
    expect(isBannered(open, "portfolio", "tax")).toBe(true);
    expect(isBannered(open, "portfolio", "holdings")).toBe(false);
    expect(
      isBannered({ ...open, [bannerKey("portfolio", "tax")]: false }, "portfolio", "tax"),
    ).toBe(false);
    for (const parked of ["holding", "similar"]) expect(isBannered({}, "stock", parked)).toBe(true);
    for (const live of [
      "head",
      "chart",
      "call",
      "results",
      "news",
      "changed",
      "numbers",
      "risks",
      "facts",
      "filings",
    ])
      expect(isBannered({}, "stock", live)).toBe(false);
  });
  it("Feedback and Marks are live pages, and the Watchlist's added band is no longer parked", () => {
    for (const s of ["feedback", "marks"]) expect(isBannered({}, s)).toBe(false);
    expect(isBannered({}, "watchlist", "added")).toBe(false);
  });
});
