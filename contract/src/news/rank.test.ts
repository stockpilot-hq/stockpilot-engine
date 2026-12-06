// News ranking, the browser's half (#445): closeness (holding 4, watchlist 3, sector 2) joined to what the Job published on each story
// (weight, agreement, fade), the three sections of Market & News, and Today's "In the news". Pure: stories and the owner's data in,
// order out. The Job's half is py/tests/jobs/test_news_rank.py.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MarketNews, type NewsStory, type StoryStock } from "../payload/payload";
import type { OwnerData } from "../screens/screens";
import { inTheNews, newsSections, rankNews } from "./rank";

const owner = (over: Partial<OwnerData> = {}): OwnerData => ({
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
  ...over,
});
const holds = (...symbols: string[]) =>
  owner({ held: symbols.map((s) => ({ symbol: s, isin: `IN-${s}`, quantity: 1 })) });
const watches = (...symbols: string[]) =>
  owner({
    watch: symbols.map((s) => ({
      id: s,
      kind: "stock" as const,
      name: null,
      isin: `IN-${s}`,
      added_at: "2026-11-01T10:00:00+05:30",
    })),
  });
const both = (held: string[], watched: string[]) => ({
  ...holds(...held),
  watch: watches(...watched).watch,
});

const stock = (symbol: string, over: Partial<StoryStock> = {}): StoryStock => ({
  symbol,
  isin: `IN-${symbol}`,
  name: `${symbol} Limited`,
  sector: "Banks",
  direction: "good",
  size: "small",
  why_en: "Orders rise.",
  why_bn: "অর্ডার বাড়ছে।",
  ...over,
});
const story = (id: string, over: Partial<NewsStory> = {}): NewsStory => ({
  id,
  title: `Story ${id}`,
  link: `https://news.example/${id}`,
  source: "Wire",
  source_count: 1,
  published_at: "2026-12-04T10:00:00+05:30",
  thumbnail: "",
  kind: "wire",
  region: "india",
  weight: 2,
  fade: 0.5,
  slow_fade: 0.9,
  size: null,
  sector: null,
  stocks: [],
  ...over,
});
const news = (stories: NewsStory[], sectors: Record<string, string[]> = {}): MarketNews => ({
  as_of: "2026-12-04",
  ranked_at: "2026-12-04T22:00:00+05:30",
  stories,
  sectors,
});
const order = (r: { story: NewsStory }[]) => r.map((x) => x.story.id);

describe("closeness", () => {
  it("is 4 for a holding, 3 for a watched stock, 2 for a sector we hold, and the best of them wins", () => {
    const stories = [
      story("held", { stocks: [stock("AAA")] }),
      story("watched", { stocks: [stock("BBB")] }),
      story("sector", { sector: "Steel" }),
      story("both", { stocks: [stock("BBB"), stock("AAA")] }),
      story("none", { stocks: [stock("ZZZ", { sector: "Gold" })] }),
    ];
    const got = rankNews(stories, both(["AAA"], ["BBB"]), { Steel: ["CCC", "AAA"] });
    const by = Object.fromEntries(got.map((r) => [r.story.id, r.closeness]));
    expect(by).toEqual({
      held: "holding",
      watched: "watchlist",
      sector: "sector",
      both: "holding",
      none: null,
    });
  });

  it("finds a sector story through the sector of a stock a story names, not only the sector the model gave", () => {
    const got = rankNews(
      [story("s", { stocks: [stock("ZZZ", { sector: "Steel" })] })],
      holds("AAA"),
      { Steel: ["AAA", "ZZZ"] },
    );
    expect(got[0]?.closeness).toBe("sector");
  });
});

describe("score = source weight x closeness x fade x agreement", () => {
  const one = (s: NewsStory, who: OwnerData, sectors = {}) => rankNews([s], who, sectors)[0]?.score;

  it("multiplies the four", () => {
    const s = story("a", { weight: 3, source_count: 2, fade: 0.5, stocks: [stock("AAA")] });
    expect(one(s, holds("AAA"))).toBeCloseTo(3 * 4 * 0.5 * 2);
    expect(one(s, watches("AAA"))).toBeCloseTo(3 * 3 * 0.5 * 2);
    expect(one(s, owner())).toBeCloseTo(3 * 1 * 0.5 * 2);
  });

  it("lets a large story close to a holding or watched stock fade slowly, and nobody else", () => {
    const large = story("a", {
      size: "large",
      fade: 0.14,
      slow_fade: 0.57,
      stocks: [stock("AAA", { size: "large" })],
    });
    expect(one(large, holds("AAA"))).toBeCloseTo(2 * 4 * 0.57);
    expect(one(large, watches("AAA"))).toBeCloseTo(2 * 3 * 0.57);
    expect(one(large, owner())).toBeCloseTo(2 * 1 * 0.14);
    const small = story("b", {
      size: "small",
      fade: 0.14,
      slow_fade: 0.57,
      stocks: [stock("AAA")],
    });
    expect(one(small, holds("AAA"))).toBeCloseTo(2 * 4 * 0.14);
    const sector = story("c", { size: null, sector: "Banks", fade: 0.14, slow_fade: 0.57 });
    expect(one(sector, holds("AAA"), { Banks: ["AAA"] })).toBeCloseTo(2 * 2 * 0.14);
  });

  it("never lets the slow fade lower a story's score", () => {
    const s = story("a", {
      size: "large",
      fade: 0.9,
      slow_fade: 0.2,
      stocks: [stock("AAA", { size: "large" })],
    });
    expect(one(s, holds("AAA"))).toBeCloseTo(2 * 4 * 0.9);
  });

  it("puts the best first", () => {
    const stories = [
      story("blog", { weight: 1, stocks: [stock("AAA")] }),
      story("filing", { weight: 3, stocks: [stock("AAA")] }),
      story("agreed", { weight: 1, source_count: 2, stocks: [stock("AAA")] }),
      story("stale", { weight: 3, fade: 0.05, stocks: [stock("AAA")] }),
    ];
    expect(order(rankNews(stories, holds("AAA"), {}))).toEqual([
      "filing",
      "agreed",
      "blog",
      "stale",
    ]);
  });
});

describe("Market & News sections", () => {
  it("sorts stories into your stocks, Indian market and world, best first in each", () => {
    const stories = [
      story("india-low", { weight: 1 }),
      story("world-low", { region: "world", weight: 1 }),
      story("india-high", { weight: 3 }),
      story("world-high", { region: "world", weight: 3 }),
      story("mine-world", { region: "world", weight: 1, stocks: [stock("AAA")] }),
      story("mine-sector", { sector: "Steel", weight: 1 }),
      story("mine-held", { weight: 2, stocks: [stock("AAA")] }),
    ];
    const got = newsSections(news(stories, { Steel: ["AAA"] }), holds("AAA"));
    expect(order(got.yours)).toEqual(["mine-held", "mine-world", "mine-sector"]);
    expect(order(got.india)).toEqual(["india-high", "india-low"]);
    expect(order(got.world)).toEqual(["world-high", "world-low"]);
  });

  it("leaves a section empty rather than inventing stories for it", () => {
    const got = newsSections(news([story("a")]), owner());
    expect(got.yours).toEqual([]);
    expect(got.world).toEqual([]);
  });

  it("keeps a sector-only story free of any stock, so the screen can mark it grey with no direction", () => {
    const [s] = newsSections(news([story("a", { sector: "Banks" })]), owner()).india;
    expect(s?.story.stocks).toEqual([]);
    expect(s?.story.sector).toBe("Banks");
  });
});

describe("Today, in the news", () => {
  it("lists the held and watched stocks that have a story, best story first, at most 12", () => {
    const symbols = Array.from({ length: 15 }, (_, i) => `S${String(i).padStart(2, "0")}`);
    const stories = symbols.map((s, i) =>
      story(`n${i}`, { weight: 1, source_count: i + 1, stocks: [stock(s)] }),
    );
    const rows = inTheNews(news(stories), holds(...symbols));
    expect(rows).toHaveLength(12);
    expect(rows.map((r) => r.symbol)).toEqual(symbols.slice(3).reverse());
  });

  it("shows each stock once, with its best story, and a holding before a watched stock of the same story", () => {
    const stories = [
      story("small", { weight: 1, stocks: [stock("AAA")] }),
      story("big", { weight: 3, stocks: [stock("AAA"), stock("BBB")] }),
    ];
    const rows = inTheNews(news(stories), both(["AAA"], ["BBB"]));
    expect(rows.map((r) => [r.symbol, r.closeness, r.story.id])).toEqual([
      ["AAA", "holding", "big"],
      ["BBB", "watchlist", "big"],
    ]);
    expect(rows[0]?.stock.direction).toBe("good");
  });

  it("holds no stock the owner neither holds nor watches, and no sector-only story", () => {
    const stories = [story("a", { stocks: [stock("ZZZ")] }), story("b", { sector: "Banks" })];
    expect(inTheNews(news(stories, { Banks: ["AAA"] }), holds("AAA"))).toEqual([]);
    expect(inTheNews(undefined, holds("AAA"))).toEqual([]);
  });
});

describe("on a recorded run of the news_tag Job", () => {
  // The numbers are what the Job published on the recorded events (kinds, agreement, fade, sectors, regions); names, links and
  // reasons are replaced by placeholders. 28 stories: 12 name stocks, 6 are world stories, 10 are Indian stories naming none.
  const recorded = MarketNews.parse(
    JSON.parse(readFileSync(new URL("./recorded-market-news.json", import.meta.url), "utf8")),
  );
  const named = recorded.stories.filter((s) => s.stocks.length);
  const ourStock = named[0]?.stocks[0] as StoryStock;
  const bankSector = "Financial Services";
  const bankStory = named.find(
    (s) => s.stocks.some((x) => x.sector === bankSector) && s.id !== named[0]?.id,
  ) as NewsStory;
  const holding = (s: StoryStock) => ({ symbol: s.symbol, isin: s.isin, quantity: 1 });
  const mine = owner({
    held: [holding(ourStock), { symbol: "OWNED-BANK", isin: "INE000OWNED0", quantity: 1 }],
  });
  const sectors = { ...recorded.sectors, [bankSector]: ["OWNED-BANK"] };

  it("places every story in exactly one section, each section best first", () => {
    const got = newsSections({ ...recorded, sectors }, mine);
    const ids = [...got.yours, ...got.india, ...got.world].map((r) => r.story.id).sort();
    expect(ids).toEqual(recorded.stories.map((s) => s.id).sort());
    for (const part of [got.yours, got.india, got.world]) {
      const scores = part.map((r) => r.score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    }
    expect(got.world.every((r) => r.story.region === "world" && r.closeness === null)).toBe(true);
    expect(got.india.every((r) => r.story.region === "india" && r.closeness === null)).toBe(true);
  });

  it("puts the stories that name our holding, or a sector we hold, in your stocks and nothing else", () => {
    const got = newsSections({ ...recorded, sectors }, mine);
    const yours = new Map(got.yours.map((r) => [r.story.id, r.closeness]));
    expect(yours.get(named[0]?.id ?? "")).toBe("holding");
    expect(yours.get(bankStory.id)).toBe("sector");
    for (const [id, closeness] of yours) {
      const s = recorded.stories.find((x) => x.id === id) as NewsStory;
      const touchesUs = s.stocks.some((x) => x.symbol === ourStock.symbol);
      const bank = s.stocks.some((x) => x.sector === bankSector) || s.sector === bankSector;
      expect(closeness === "holding" ? touchesUs : bank).toBe(true);
    }
  });

  it("scores a holding's story four times a story of no closeness, other numbers equal", () => {
    const story = { ...(named[0] as NewsStory), size: "small" as const };
    const off = rankNews([story], owner(), {})[0]?.score as number;
    const on = rankNews([story], owner({ held: [holding(ourStock)] }), {})[0]?.score as number;
    expect(on / off).toBeCloseTo(4);
  });

  it("lists in the news only the stocks we hold or watch", () => {
    const rows = inTheNews(recorded, mine);
    expect(rows.map((r) => r.symbol)).toEqual([ourStock.symbol]);
    expect(rows[0]?.closeness).toBe("holding");
  });
});
