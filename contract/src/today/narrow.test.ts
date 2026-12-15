// What the Worker sends one owner of a shared screen: only the stocks this owner holds, watches or hid, and for Today only the fields its list
// draws. Pure: a screen and the owner data in, a smaller screen of the same shape out.
import { describe, expect, it } from "vitest";
import type { MarksScreen, TodayScreen, WatchlistScreen } from "../screens/list-screens";
import type { OwnerData } from "../screens/screens";
import type { StockListRow } from "../screens/stock-list";
import { narrowScreen, OWNER_SCREENS } from "./narrow";

const row = (symbol: string, isin: string): StockListRow => ({
  symbol,
  isin,
  name: `${symbol} Mills`,
  sector: "Textiles",
  price: 100,
  prev_close: 99,
  price_on: "2026-12-03",
  delivery_pct: 41.5,
  spark: [98, 99, 100],
  rank: 7,
  verdict: "Hold",
  chance: 0.45,
  stop_at: 80,
  up_at: null,
  down_at: null,
  call_on: "2026-12-03",
  model_view: { on: "2026-12-03", call: "buy", chance_pct: 61, two_views: true },
});
const owner: OwnerData = {
  watch: [
    {
      id: "AAA",
      kind: "stock",
      name: null,
      isin: "INE000A00001",
      added_at: "2026-11-01T10:00:00+05:30",
    },
    { id: "F1", kind: "fund", name: "A fund", isin: null, added_at: "2026-11-01T10:00:00+05:30" },
  ],
  held: [{ symbol: "BBB", isin: "INE000B00002", quantity: 3 }],
  held_as_of: null,
  not_now: [
    {
      symbol: "CCC",
      isin: "INE000C00003",
      until: "2999-01-01T00:00:00+05:30",
      created_at: "2026-11-01T10:00:00+05:30",
    },
  ],
  never_show: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
};
const list = [
  row("AAA", "INE000A00001"),
  row("BBB", "INE000B00002"),
  row("CCC", "INE000C00003"),
  row("DDD", "INE000D00004"),
  row("EEE", "INE000E00005"),
];
const envelope = { as_of: "2026-12-03", built_at: "2026-12-03T10:00:00Z", hash: "abcdefgh" };
const watchlist = (): WatchlistScreen => ({
  key: "watchlist",
  ...envelope,
  body: { version: 1, sections: { stocks: { as_of: "2026-12-03", stocks: list } } },
});

describe("narrowScreen", () => {
  it("names the screens it narrows", () => {
    expect([...OWNER_SCREENS]).toEqual(["today", "watchlist", "marks"]);
  });

  it("keeps the watched, held and hidden stocks of the Watchlist list, without the month of closes no row draws", () => {
    const s = narrowScreen("watchlist", watchlist(), owner);
    expect(s.body.sections.stocks?.stocks).toEqual(
      list.slice(0, 3).map((r) => ({ ...r, spark: [] })),
    );
  });

  it("drops a Never-show stock from Today and the Watchlist list, though it is watched or held", () => {
    const never = {
      ...owner,
      never_show: [
        { symbol: "BBB", isin: "INE000B00002", created_at: "2026-11-01T10:00:00+05:30" },
      ],
    };
    const today: TodayScreen = {
      key: "today",
      ...envelope,
      body: { version: 1, sections: { stocks: { as_of: "2026-12-03", stocks: list } } },
    };
    const rows = narrowScreen("today", today, never).body.sections.stocks?.stocks ?? [];
    expect(rows.map((r) => r.symbol)).toEqual(["AAA", "CCC"]);
    const wl = narrowScreen("watchlist", watchlist(), never).body.sections.stocks?.stocks ?? [];
    expect(wl.map((r) => r.symbol)).toEqual(["AAA", "CCC"]);
  });

  it("gives Today the same stocks without the fields its list never draws", () => {
    const today: TodayScreen = {
      key: "today",
      ...envelope,
      body: { version: 1, sections: { stocks: { as_of: "2026-12-03", stocks: list } } },
    };
    const rows = narrowScreen("today", today, owner).body.sections.stocks?.stocks ?? [];
    expect(rows.map((r) => r.symbol)).toEqual(["AAA", "BBB", "CCC"]);
    expect(rows[0]).toMatchObject({
      price: 100,
      verdict: "Hold",
      model_view: { call: "buy" },
      stop_at: 80,
    });
    expect(rows[0]).toMatchObject({ spark: [], sector: "Textiles", delivery_pct: 41.5, rank: 7 });
  });

  it("keeps only the filings and stories that touch a stock this owner has", () => {
    const filing = (id: string, isin: string) => ({
      id,
      isin,
      source: "nse" as const,
      kind: "results" as const,
      headline: "h",
      summary: "",
      url: "",
      disclosed_at: "2026-12-03T10:00:00+05:30",
    });
    const story = (id: string, isin: string, symbol: string) =>
      ({ id, title: id, stocks: [{ isin, symbol, name: symbol, size: "large" }] }) as never;
    const today: TodayScreen = {
      key: "today",
      ...envelope,
      body: {
        version: 1,
        sections: {
          stocks: { as_of: "2026-12-03", stocks: list },
          events: {
            as_of: "2026-12-03",
            since: null,
            missing_sources: [],
            events: [filing("e1", "INE000A00001"), filing("e2", "INE000D00004")],
          },
          news: {
            as_of: "2026-12-03",
            ranked_at: "2026-12-03T10:00:00Z",
            sectors: {},
            stories: [story("s1", "INE000B00002", "BBB"), story("s2", "INE000E00005", "EEE")],
          },
        },
      },
    };
    const s = narrowScreen("today", today, owner).body.sections;
    expect(s.events?.events.map((e) => e.id)).toEqual(["e1"]);
    expect(s.news?.stories.map((x) => (x as { id: string }).id)).toEqual(["s1"]);
  });

  it("keeps only the marks of stocks this owner tracks", () => {
    const mark = (isin: string, symbol: string) => ({
      isin,
      symbol,
      name: symbol,
      kind: "verdict" as const,
      from: "Hold",
      to: "Buy",
      run: "r2",
    });
    const marks: MarksScreen = {
      key: "marks",
      ...envelope,
      body: {
        version: 1,
        sections: {
          changes: {
            as_of: "2026-12-03",
            items: [
              mark("INE000A00001", "AAA"),
              mark("INE000B00002", "BBB"),
              mark("INE000C00003", "CCC"),
              mark("INE000D00004", "DDD"),
            ],
          },
        },
      },
    };
    // Tracked is held or watched: a hidden stock (CCC) is not tracked, so its marks stay out of the changed count.
    expect(
      narrowScreen("marks", marks, owner).body.sections.changes.items.map((m) => m.symbol),
    ).toEqual(["AAA", "BBB"]);
  });

  it("changes nothing in the screen it was given", () => {
    const s = watchlist();
    narrowScreen("watchlist", s, owner);
    expect(s.body.sections.stocks?.stocks).toHaveLength(5);
  });
});
