import { describe, expect, it } from "vitest";
import { analyseOverlayName } from "../keys/keys";
import { AnalyseOverlay, overlayPath, PRICES_OVERLAY, PricesOverlay } from "./screens";

// The expected names are what the Python Job writes (`analyse_overlay_name`): the Job and the client must agree.
describe("overlays", () => {
  it("names a stock's Analyse overlay as a store token", () => {
    expect(analyseOverlayName("tcs")).toBe("analyse.TCS");
    expect(analyseOverlayName("M&M")).toBe("analyse.M-and-M");
  });

  it("reads an overlay at its own pointer path", () => {
    expect(overlayPath(PRICES_OVERLAY)).toBe("/api/pointer/overlay/prices");
    expect(overlayPath(analyseOverlayName("M&M"))).toBe("/api/pointer/overlay/analyse.M-and-M");
  });

  it("checks the shapes the Jobs write", () => {
    const prices = { as_of: "2026-12-03", prices: { AAA: { close: 10.5, prev_close: null } } };
    expect(PricesOverlay.parse(prices)).toEqual(prices);
    expect(() => PricesOverlay.parse({ as_of: "x", prices: {} })).toThrow();
    const call = {
      symbol: "AAA",
      day: "2026-12-04",
      call: "buy",
      chance_pct: 60,
      source: "code",
      summary_en: null,
      summary_bn: null,
      reasons: [],
      risks: [],
      model: null,
      note: null,
      stored_at: "2026-12-04 10:00",
    };
    expect(AnalyseOverlay.parse(call).day).toBe("2026-12-04");
  });
});
