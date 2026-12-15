// The Market & News list rules as pure functions: which stories are archived, how stock cards and the India and World feeds are
// ordered, and which story carries the "Big story" tag.
import { newsStory, type OwnerData, stockListRow, storyStock } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import {
  archiveCutoff,
  bigStoryId,
  feedStories,
  isArchived,
  searchStories,
  stockCards,
} from "./newsview";

const watched = (id: string) => ({
  id,
  kind: "stock",
  name: null,
  isin: `INE000${id}000`,
  added_at: "2026-11-01T10:00:00+05:30",
});
const owner = {
  watch: [watched("BBB")],
  held: [{ symbol: "AAA", isin: "INE000AAA000", quantity: 10 }],
  held_as_of: "2026-12-03",
  not_now: [],
  never_show: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
} as unknown as OwnerData;
describe("archive cut-off: older than 2 trading days", () => {
  it("counts back over weekdays", () => {
    expect(archiveCutoff("2026-12-04")).toBe("2026-12-02"); // Fri -> Wed
    expect(archiveCutoff("2026-12-07")).toBe("2026-12-03"); // Mon -> Thu
  });
  it("keeps the two days before the newest and archives the day before them", () => {
    const at = (p: string) => newsStory("a", { published_at: p });
    expect(isArchived(at("2026-12-02T09:00:00+05:30"), "2026-12-04")).toBe(false);
    expect(isArchived(at("2026-12-01T23:00:00+05:30"), "2026-12-04")).toBe(true);
  });
});

describe("stock cards", () => {
  const stories = [
    newsStory("low", { weight: 1, stocks: [storyStock("AAA")] }),
    newsStory("top", { weight: 3, stocks: [storyStock("BBB", { direction: "bad" })] }),
    newsStory("new", {
      weight: 1,
      published_at: "2026-12-04T15:00:00+05:30",
      stocks: [storyStock("AAA", { direction: "mixed" })],
    }),
  ];
  const rows = [stockListRow("AAA"), stockListRow("BBB"), stockListRow("CCC")];
  const withC = {
    ...owner,
    watch: [watched("BBB"), watched("CCC")],
  } as unknown as OwnerData;

  it("makes one card per held or watched stock, strongest top story first, no-news stocks last", () => {
    const cards = stockCards(stories, withC, rows, "ranked");
    expect(cards.map((c) => c.symbol)).toEqual(["BBB", "AAA", "CCC"]);
    expect(cards.map((c) => c.role)).toEqual(["watch", "hold", "watch"]);
    expect(cards[2]?.stories).toEqual([]);
  });
  it("ranks a card's stories by weight then freshness, and by time under Latest", () => {
    const ranked = stockCards(stories, owner, rows, "ranked").find((c) => c.symbol === "AAA");
    expect(ranked?.stories.map((s) => s.story.id)).toEqual(["new", "low"]);
    const latest = stockCards(stories, owner, rows, "latest");
    expect(latest.map((c) => c.symbol)).toEqual(["AAA", "BBB"]);
    expect(latest[0]?.stories.map((s) => s.story.id)).toEqual(["new", "low"]);
  });
  it("carries the portfolio rule's call word for a held stock the rule acts on, as its pane shows it (#541)", () => {
    const held = {
      ...owner,
      held: [{ symbol: "AAA", isin: "INE000AAA000", quantity: 100 }],
      watch: [watched("BBB")],
    } as unknown as OwnerData;
    const called = [
      stockListRow("AAA", { verdict: "Hold", chance: 0.5 }),
      stockListRow("BBB", { verdict: "Hold", chance: 0.5 }),
    ];
    const cards = stockCards(stories, held, called, "ranked");
    expect(cards.map((c) => [c.symbol, c.rule?.word])).toEqual([
      ["BBB", undefined],
      ["AAA", "Trim"],
    ]);
  });
  it("makes a card for a stock the news names that we neither hold nor watch, with every story that names it", () => {
    const named = [
      newsStory("o1", { stocks: [storyStock("ZZZ")] }),
      newsStory("o2", { stocks: [storyStock("ZZZ", { direction: "bad" })] }),
      newsStory("o3", { stocks: [storyStock("ZZZ"), storyStock("AAA")] }),
      newsStory("o4", { stocks: [storyStock("ZZZ")] }),
    ];
    const cards = stockCards(named, owner, rows, "ranked");
    const z = cards.find((c) => c.symbol === "ZZZ");
    expect(z?.role).toBe("other");
    expect(z?.name).toBe("ZZZ Mills");
    expect(z?.stories).toHaveLength(4);
    expect(cards.find((c) => c.symbol === "AAA")?.stories).toHaveLength(1);
  });
  it("ranks cards and their stories by severity (size x weight x sources x fade), a held stock first among equals", () => {
    const big = (sym: string, size: "small" | "large") => storyStock(sym, { size });
    const list = [
      newsStory("s1", { stocks: [big("ZZZ", "small")] }),
      newsStory("s2", { stocks: [big("ZZZ", "large")], weight: 1 }),
      newsStory("s3", { stocks: [big("AAA", "small")] }),
      newsStory("s4", { stocks: [big("YYY", "small")] }),
    ];
    const cards = stockCards(list, owner, rows, "ranked");
    // ZZZ's large story: 3 x 1 x 1 x max(0.5, 0.9) = 2.7; the small ones: 1 x 2 x 1 x 0.5 = 1
    expect(cards.map((c) => c.symbol)).toEqual(["ZZZ", "AAA", "YYY", "BBB"]);
    expect(cards[0]?.stories.map((s) => s.story.id)).toEqual(["s2", "s1"]);
  });
  it("carries the direction the story has for that stock", () => {
    const c = stockCards(stories, owner, rows, "ranked").find((x) => x.symbol === "BBB");
    expect(c?.stories[0]?.direction).toBe("bad");
  });
});

describe("feeds", () => {
  const stories = [
    newsStory("old-big", { weight: 3, published_at: "2026-12-04T09:00:00+05:30" }),
    newsStory("new-small", { weight: 1, published_at: "2026-12-04T15:00:00+05:30" }),
    newsStory("world", { region: "world" }),
  ];
  it("lists one region, strongest first or newest first", () => {
    const ids = (order: "ranked" | "latest") =>
      feedStories(stories, "india", owner, {}, order).map((r) => r.story.id);
    expect(ids("ranked")).toEqual(["old-big", "new-small"]);
    expect(ids("latest")).toEqual(["new-small", "old-big"]);
    expect(feedStories(stories, "world", owner, {}, "ranked")).toHaveLength(1);
  });
});

describe("Big story tag", () => {
  it("goes on the first story only when it has the top weight of the list", () => {
    expect(bigStoryId([newsStory("a", { weight: 3 }), newsStory("b", { weight: 3 })])).toBe("a");
    expect(bigStoryId([newsStory("a", { weight: 2 }), newsStory("b", { weight: 3 })])).toBeNull();
    expect(bigStoryId([newsStory("a", { weight: 1 })])).toBeNull();
    expect(bigStoryId([])).toBeNull();
  });
});

describe("archive search", () => {
  it("matches title, source and stock names, ignoring case", () => {
    const s = [
      newsStory("a", { title: "Rate cut hopes" }),
      newsStory("b", { source: "Mint" }),
      newsStory("c", { stocks: [storyStock("XYZ")] }),
    ];
    expect(searchStories(s, "rate").map((x) => x.id)).toEqual(["a"]);
    expect(searchStories(s, "MINT").map((x) => x.id)).toEqual(["b"]);
    expect(searchStories(s, "xyz mills").map((x) => x.id)).toEqual(["c"]);
    expect(searchStories(s, "  ")).toHaveLength(3);
  });
});
