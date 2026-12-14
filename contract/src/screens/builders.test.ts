import { describe, expect, it } from "vitest";
import { MarkChange } from "../marks/marks";
import {
  eventRow,
  ideaCandidate,
  ideasScreen,
  markChange,
  marketNews,
  marketScreen,
  marksScreen,
  newsStory,
  stockListRow,
  storyStock,
  todayScreen,
  watchlistScreen,
} from "./builders";
import { EventRow } from "./events";
import { IdeaCandidate, IdeasPayload } from "./ideas";
import { MarksScreen, TodayScreen, WatchlistScreen } from "./list-screens";
import { MarketNews, MarketPayload, NewsStory, StoryStock } from "./market";
import { StockListRow } from "./stock-list";

describe("the typed row builders", () => {
  it("each builds a row its schema accepts", () => {
    expect(StockListRow.parse(stockListRow("AAA"))).toEqual(stockListRow("AAA"));
    expect(StoryStock.parse(storyStock("AAA"))).toEqual(storyStock("AAA"));
    expect(NewsStory.parse(newsStory("n1"))).toEqual(newsStory("n1"));
    expect(MarketNews.parse(marketNews([newsStory("n1")])).stories).toHaveLength(1);
    expect(EventRow.parse(eventRow("AAA"))).toEqual(eventRow("AAA"));
    expect(IdeaCandidate.parse(ideaCandidate(1))).toEqual(ideaCandidate(1));
    expect(MarkChange.parse(markChange("INE000AAA000", "verdict", "r1"))).toEqual(
      markChange("INE000AAA000", "verdict", "r1"),
    );
  });

  it("keys a row to its symbol, so two stocks never share an ISIN", () => {
    expect(stockListRow("AAA").isin).not.toBe(stockListRow("BBB").isin);
    expect(stockListRow("AAA").symbol).toBe("AAA");
  });

  it("an override replaces a field and leaves the rest", () => {
    const row = stockListRow("AAA", { verdict: "Buy", chance: 0.7 });
    expect(row.verdict).toBe("Buy");
    expect(row.chance).toBe(0.7);
    expect(row.price).toBe(stockListRow("AAA").price);
  });

  it("a field the row type does not have is a compile error", () => {
    // @ts-expect-error `colour` is not on a stock list row: the builder is typed by the row.
    stockListRow("AAA", { colour: "red" });
    // @ts-expect-error `Maybe` is not a verdict.
    stockListRow("AAA", { verdict: "Maybe" });
  });

  it("each screen builder wraps its sections in an envelope its screen schema accepts", () => {
    const stocks = { as_of: "2026-11-27", stocks: [stockListRow("AAA")] };
    expect(TodayScreen.parse(todayScreen({ stocks }))).toMatchObject({ key: "today" });
    expect(WatchlistScreen.parse(watchlistScreen(stocks))).toMatchObject({ key: "watchlist" });
    expect(
      MarksScreen.parse(marksScreen([markChange("INE000AAA000", "news", "r1")])),
    ).toMatchObject({
      key: "marks",
    });
    expect(MarketPayload.parse(marketScreen({ news: undefined }))).toMatchObject({ key: "market" });
    expect(
      IdeasPayload.parse(
        ideasScreen({
          as_of: "2026-12-03",
          universe: 1,
          ranked: 1,
          families: [],
          sector_strength: { dates: [], series: [] },
          top: [ideaCandidate(1)],
        }),
      ).body.sections.ranking?.top,
    ).toHaveLength(1);
  });
});
