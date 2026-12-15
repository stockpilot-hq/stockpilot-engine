import { describe, expect, it } from "vitest";
import { analyseOverlayName, NEWS_DAYS_OVERLAY, newsMonthOverlayName } from "../keys/keys";
import {
  AnalyseOverlay,
  NewsDay,
  NewsDays,
  NewsMonth,
  overlayPath,
  PRICES_OVERLAY,
  PricesOverlay,
} from "./screens";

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
    // a live quote (#449) says when it was read; the morning overlay has no time
    const live = { ...prices, at: "2026-12-03T11:45:00+05:30" };
    expect(PricesOverlay.parse(live)).toEqual(live);
    expect(() => PricesOverlay.parse({ ...prices, at: "yesterday" })).toThrow();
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

  it("reads the news archive at one overlay for the days and one for each month", () => {
    expect(overlayPath(NEWS_DAYS_OVERLAY)).toBe("/api/pointer/overlay/news-days");
    expect(overlayPath(newsMonthOverlayName("2026-12"))).toBe("/api/pointer/overlay/news.2026-12");
  });

  it("checks the news archive shapes: the days newest first, a day as many stories as the market section holds", () => {
    const days = {
      days: [
        { day: "2026-12-06", count: 12 },
        { day: "2026-12-05", count: 3 },
      ],
    };
    expect(NewsDays.parse(days)).toEqual(days);
    expect(() => NewsDays.parse({ days: [{ day: "6 Dec", count: 1 }] })).toThrow();
    const story = {
      id: "a",
      title: "T",
      link: "https://x.test/a",
      source: "S",
      source_count: 1,
      published_at: "2026-12-06T09:00:00+05:30",
      thumbnail: "",
      kind: "wire",
      region: "india",
      weight: 2,
      fade: 0.5,
      slow_fade: 0.5,
      size: null,
      sector: null,
      stocks: [],
    };
    const many = {
      as_of: "2026-12-06",
      ranked_at: "2026-12-07 00:00",
      sectors: {},
      stories: Array.from({ length: 300 }, () => story),
    };
    expect(NewsDay.parse(many).stories).toHaveLength(300);
    expect(() =>
      NewsDay.parse({ ...many, stories: Array.from({ length: 501 }, () => story) }),
    ).toThrow();
    const month = { days: [many, { ...many, as_of: "2026-12-05" }] };
    expect(NewsMonth.parse(month).days).toHaveLength(2);
    expect(() => NewsMonth.parse({ days: [{ ...many, as_of: "6 Dec" }] })).toThrow();
  });
});
