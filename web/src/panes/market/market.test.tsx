// Market & News as the owner approved it (#521, M-a and L1): a collapsible market card, then one card per stock we hold or watch with
// its top stories, then India and World as ranked feeds, a Latest toggle and a dated Archive with search. Every list states its order;
// an empty section shows one short line and stays. In English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import pane from "./index";

beforeEach(() => window.history.replaceState({}, "", "/market")); // a picked row is named in the address
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const story = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Story ${id}`,
  link: `https://news.example/${id}`,
  source: "Wire",
  source_count: 1,
  published_at: "2026-12-04T13:00:00+05:30",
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
const tag = (symbol: string, direction = "good") => ({
  symbol,
  isin: `INE000${symbol}000`,
  name: `${symbol} Works Limited`,
  sector: null,
  direction,
  size: "small",
  why_en: "Orders rise.",
  why_bn: "অর্ডার বাড়ছে।",
});
const row = (symbol: string, over: Record<string, unknown> = {}) => ({
  symbol,
  isin: `INE000${symbol}000`,
  name: `${symbol} Works Limited`,
  sector: null,
  price: 110,
  prev_close: 100,
  price_on: "2026-12-04",
  delivery_pct: null,
  spark: [],
  rank: null,
  verdict: "Buy",
  chance: 0.7,
  stop_at: null,
  call_on: "2026-12-04",
  ...over,
});
const owner = {
  watch: [
    {
      id: "BBB",
      kind: "stock",
      name: null,
      isin: "INE000BBB000",
      added_at: "2026-11-01T10:00:00+05:30",
    },
    {
      id: "CCC",
      kind: "stock",
      name: null,
      isin: "INE000CCC000",
      added_at: "2026-11-02T10:00:00+05:30",
    },
  ],
  held: [{ symbol: "AAA", isin: "INE000AAA000", quantity: 10 }],
  held_as_of: "2026-12-03",
  not_now: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
};
const ix = (name: string, close: number, change_pct: number, trend: number[] = [10, 20, 15]) => ({
  name,
  close,
  change_pct,
  pe: null,
  pb: null,
  div_yield: null,
  trend,
});
const sections = {
  indices: {
    as_of: "2026-12-04",
    missing_days: [],
    breadth: { advances: 1200, declines: 800, unchanged: 100 },
    week52: { highs: 12, lows: 3 },
    indices: [
      ix("NIFTY 50", 25000, 0.5),
      ix("NIFTY BANK", 55000, -1.2, [30, 20, 25, 10]),
      ix("NIFTY IT", 40000, 2.1),
      ix("NIFTY SMALLCAP 100", 17000, 0.2),
      ix("India VIX", 12.5, -0.4),
    ],
  },
  flows: {
    as_of: "2026-12-04",
    since: "2026-11-01",
    missing_days: [],
    days: [
      {
        date: "2026-12-04",
        fii: { buy: 9000, sell: 9456, net: -456 },
        dii: { buy: 12000, sell: 10000, net: 2000 },
      },
    ],
  },
  movers: {
    as_of: "2026-12-04",
    floor_cr: 1,
    unnamed: 0,
    gainers: [{ symbol: "UPP", name: "Upp Ltd", close: 50, change_pct: 9, turnover_cr: 10 }],
    losers: [{ symbol: "DNN", name: "Dnn Ltd", close: 20, change_pct: -8, turnover_cr: 5 }],
  },
  sector: {
    as_of: "2026-12-04",
    sectors: [
      { name: "Metals", d1: -1.5, m1: null, m3: null, mood: null },
      { name: "Software", d1: 2.2, m1: null, m3: null, mood: null },
    ],
  },
};
const market = (secs: Record<string, unknown>) => ({
  key: "market",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections: secs },
});
const news = (stories: unknown[]) => ({
  as_of: "2026-12-04",
  ranked_at: "2026-12-04T22:00:00+05:30",
  stories,
  sectors: {},
});
const watchlist = (stocks: unknown[]) => ({
  key: "watchlist",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: "e".repeat(64),
  body: { version: 1, sections: { stocks: { as_of: "2026-12-04", stocks } } },
});

function show(
  secs: Record<string, unknown>,
  opts: { lang?: "en" | "bn"; overlays?: Record<string, unknown>; rows?: unknown[] } = {},
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      screenAnswers(
        {
          market: market(secs),
          watchlist: watchlist(opts.rows ?? [row("AAA"), row("BBB"), row("CCC")]),
        },
        owner,
        opts.overlays ?? {},
      ),
    ),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    opts.lang ?? "en",
  );
  const C = pane.Component;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <C />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

const cards = () => screen.getAllByTestId("stock-row");
const nameOf = (c: Element) => c.querySelector("[data-part=name]")?.textContent;
const names = () => cards().map(nameOf);
const cardStories = (c: Element) =>
  [...c.querySelectorAll("[data-testid=card-story]")].map((x) => x.textContent);
const headlines = (el: HTMLElement) =>
  [...el.querySelectorAll("[data-testid=story-title]")].map((h) => h.textContent);

describe("market card", () => {
  it("closed: two lines with indices, VIX word, breadth, flows, best and worst sector", async () => {
    show({ ...sections, news: news([]) });
    const head = await screen.findByRole("button", { name: /Market today/ });
    expect(head.getAttribute("aria-expanded")).toBe("false");
    const l1 = screen.getByTestId("card-line1").textContent ?? "";
    for (const w of ["Nifty 50", "Nifty Bank", "Nifty IT", "Smallcap 100", "India VIX", "calm"])
      expect(l1).toContain(w);
    expect(l1).toContain("25,000");
    expect(l1).toContain("−1.2%");
    const l2 = screen.getByTestId("card-line2").textContent ?? "";
    for (const w of ["1,200 up", "800 down", "FII net", "−Rs 456 cr", "DII net", "+Rs 2,000 cr"])
      expect(l2).toContain(w);
    expect(l2).toContain("Software");
    expect(l2).toContain("Metals");
    expect(screen.queryByTestId("card-body")).toBeNull();
  });

  it("opens with the keyboard and states the order of each list", async () => {
    show({ ...sections, news: news([]) });
    const head = await screen.findByRole("button", { name: /Market today/ });
    fireEvent.keyDown(head, { key: "Enter" });
    const body = await screen.findByTestId("card-body");
    expect(head.getAttribute("aria-expanded")).toBe("true");
    const text = body.textContent ?? "";
    expect(text).toContain("Sorted by: biggest move first");
    expect(text).toContain("Sorted by: larger net flow first");
    expect(text).toContain("Sorted by: biggest percent move first");
    expect(text).toContain("Sorted by: best to worst move today");
    // the larger net flow (DII) is listed before FII
    expect(text.indexOf("Indian funds")).toBeLessThan(text.indexOf("Foreign investors"));
    // indices: the four headline indices come first, each with its chart
    const first = within(body).getAllByTestId("index-card")[0];
    expect(first?.textContent).toContain("Nifty 50");
    fireEvent.click(head);
    expect(screen.queryByTestId("card-body")).toBeNull();
  });

  it("shows one short line for every part with no data, and stays", async () => {
    show({ news: news([]) });
    expect((await screen.findByTestId("card-line1")).textContent).toContain(
      "No market figures yet.",
    );
    fireEvent.click(screen.getByRole("button", { name: /Market today/ }));
    const body = await screen.findByTestId("card-body");
    for (const w of [
      "No index figures yet.",
      "No flows saved yet.",
      "No movers for this day yet.",
      "No sector figures yet.",
    ])
      expect(body.textContent).toContain(w);
  });
});

describe("market card: trend lines and 52-week counts (RULES 7)", () => {
  it("draws a trend line for each of the four indices, green or red by how the month ended, and none for India VIX", async () => {
    show({ ...sections, news: news([]) });
    await screen.findByTestId("card-line1");
    const lines = screen.getAllByTestId("trend");
    expect(lines).toHaveLength(4);
    expect(lines.map((l) => l.getAttribute("data-tone"))).toEqual(["up", "dn", "up", "up"]);
    expect(lines[0]?.querySelector("polyline")?.getAttribute("points")).toBe("0,20 22,2 44,11");
    expect(
      within(screen.getByTestId("card-line1"))
        .getByText("India VIX")
        .closest(".mk-i")
        ?.querySelector("svg"),
    ).toBeNull();
  });

  it("an index with no trend gets no line, not an empty one", async () => {
    show({
      ...sections,
      indices: { ...sections.indices, indices: [ix("NIFTY 50", 25000, 0.5, [])] },
      news: news([]),
    });
    await screen.findByTestId("card-line1");
    expect(screen.queryByTestId("trend")).toBeNull();
  });

  it("line 2 gives the 52-week highs and lows, and leaves them out when we do not have them", async () => {
    const view = show({ ...sections, news: news([]) });
    await screen.findByTestId("card-line2");
    expect(screen.getByTestId("card-line2").textContent).toContain("52-week");
    expect(screen.getByTestId("card-line2").textContent).toContain("12 highs / 3 lows");
    view.unmount();
    show({ ...sections, indices: { ...sections.indices, week52: null }, news: news([]) });
    await screen.findByTestId("card-line2");
    expect(screen.getByTestId("card-line2").textContent).not.toContain("52-week");
  });
});

const headerOf = (c: HTMLElement) => c.querySelector("button.lrow") as HTMLElement;
const selected = () => document.querySelector('[aria-current="true"]');
const selectedName = () => selected()?.querySelector("[data-part=name]")?.textContent ?? null;
const feed = (region: "india" | "world") =>
  [...document.querySelectorAll(`[data-feed="${region}"]`)] as HTMLElement[];
const feedHeadlines = (region: "india" | "world") => feed(region).flatMap(headlines);

describe("the list and the stock pane (RULES 1-3, 10-11, 27)", () => {
  const stories = [
    story("a1", { weight: 3, stocks: [tag("AAA")] }),
    story("a2", { weight: 2, stocks: [tag("AAA", "bad")] }),
    story("a3", { weight: 1, stocks: [tag("AAA", "mixed")] }),
    story("a4", { weight: 1, published_at: "2026-12-04T09:00:00+05:30", stocks: [tag("AAA")] }),
    story("b1", {
      weight: 1,
      published_at: "2026-12-04T15:00:00+05:30",
      stocks: [tag("BBB")],
    }),
  ];

  it("puts the list and a pane side by side, and the first card is selected with its stock in the pane", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    expect(document.querySelector(".lp .lp-list")).toBeTruthy();
    expect(document.querySelector(".lp .lp-pane [data-testid=stock-detail]")).toBeTruthy();
    expect(selectedName()).toBe("AAA Works Limited");
    expect(document.querySelector(".lp")?.getAttribute("data-open")).toBe("list"); // a phone shows the list alone until a card is opened
  });

  it("one card per stock, strongest top story first, with price, role, verdict and day move", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    // a stock with no story gets no card, only the count line after the cards
    expect(names()).toEqual(["AAA Works Limited", "BBB Works Limited"]);
    expect(screen.getByTestId("yours-quiet").textContent).toBe(
      "1 of your stocks have no news today.",
    );
    const a = cards()[0] as HTMLElement;
    expect(a.textContent).toContain("Holding");
    expect(a.textContent).toContain("Trim"); // the call is Buy, but the one stock held is over the size cap: the word its pane shows (#541)
    expect(a.textContent).toContain("+10.0%");
    expect(cards()[1]?.textContent).toContain("Watching");
  });

  it("opens the stock when the card is clicked anywhere, not only on its header or a headline", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    fireEvent.click(cards()[1] as HTMLElement);
    expect(selectedName()).toBe(nameOf(cards()[1] as Element));
  });

  it("is the shared stock row: the same header parts as Today, Watchlist and Ideas, with its stories under it", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    for (const c of cards())
      expect(
        [...c.querySelectorAll("[data-part]")].map((e) => e.getAttribute("data-part")),
      ).toEqual(["name", "symbol", "role", "call", "price", "move", "star"]);
  });

  it("shows every story that names the stock, each with its source, time and good or bad for the stock (the approved card)", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    const a = cards()[0] as HTMLElement;
    expect(cardStories(a)).toEqual(["Story a1", "Story a2", "Story a3", "Story a4"]);
    const metas = [...a.querySelectorAll(".mk-meta")].map((m) => m.textContent ?? "");
    expect(metas[0]).toContain("Wire");
    expect(metas[0]).toContain("Good for it");
    expect(metas[1]).toContain("Bad for it");
    expect(metas[2]).toContain("Mixed");
    expect(cardStories(cards()[1] as Element)).toEqual(["Story b1"]);
  });

  it("tags the first story of a card or feed 'Big story' only when it has the top weight", async () => {
    show({
      ...sections,
      news: news([...stories, story("i1", { weight: 3 }), story("i2", { weight: 1 })]),
    });
    await screen.findAllByTestId("stock-row");
    expect(within(feed("india")[0] as HTMLElement).getAllByText("Big story")).toHaveLength(1);
    expect(within(feed("india")[1] as HTMLElement).queryByText("Big story")).toBeNull();
    expect(within(cards()[0] as HTMLElement).getAllByText("Big story")).toHaveLength(1);
    expect(within(cards()[1] as HTMLElement).queryByText("Big story")).toBeNull();
  });

  it("clicking a card header selects that card and puts its stock in the pane", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    fireEvent.click(headerOf(cards()[1] as HTMLElement));
    expect(selectedName()).toBe("BBB Works Limited");
    expect(document.querySelector(".lp")?.getAttribute("data-open")).toBe("pane");
    expect(document.querySelector(".lp-pane [data-testid=stock-detail]")).toBeTruthy();
  });

  it("clicking a headline inside a card keeps that card the selected one (RULES 30)", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    fireEvent.click(within(cards()[1] as HTMLElement).getByText("Story b1"));
    expect(selectedName()).toBe("BBB Works Limited");
  });

  it("arrow keys move down and up through the cards (RULES 31)", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(selectedName()).toBe("BBB Works Limited");
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(selectedName()).toBe("AAA Works Limited");
  });

  it("Latest orders cards and stories by time", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    expect(screen.getAllByText("Sorted by: strongest story first.").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Latest" }));
    expect(screen.getAllByText("Sorted by: newest story first.").length).toBeGreaterThan(0);
    expect(names()).toEqual(["BBB Works Limited", "AAA Works Limited"]);
    expect(cardStories(cards()[1] as Element)).toEqual([
      "Story a1",
      "Story a2",
      "Story a3",
      "Story a4",
    ]);
  });

  it("keeps a stock we hold when the watchlist screen has no row for it", async () => {
    show({ ...sections, news: news(stories) }, { rows: [row("BBB")] });
    await screen.findAllByTestId("stock-row");
    const a = names();
    expect(a).toContain("AAA");
  });

  it("reads its stocks from the owner's narrowed list, never the full public watchlist screen (#544)", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    const asked = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) =>
      String(c[0]),
    );
    expect(asked).toContain("/api/my/screen/watchlist");
    expect(asked.filter((u) => /\/api\/screen\/[^/]+\/watchlist/.test(u))).toEqual([]);
  });
});

describe("India and World feeds", () => {
  const stories = [
    story("i1", { weight: 3, stocks: [tag("AAA")], sector: "Banks" }),
    story("i2", { weight: 1, published_at: "2026-12-04T16:00:00+05:30", stocks: [tag("ZZZ")] }),
    story("w1", { region: "world", weight: 2 }),
  ];
  it("lists each region ranked after the cards, with chips only for stocks of ours", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    expect(feedHeadlines("india")).toEqual(["Story i1", "Story i2"]);
    const chips = screen.getAllByTestId("story-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["AAA Works Limited"]);
    expect(feed("india")[0]?.textContent).toContain("India · Banks");
    expect(feedHeadlines("world")).toEqual(["Story w1"]);
  });
  it("Latest lists the feed newest first", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    fireEvent.click(screen.getByRole("button", { name: "Latest" }));
    expect(feedHeadlines("india")).toEqual(["Story i2", "Story i1"]);
  });
  it("selecting a headline in a feed clears the card selection and shows the story in the pane (RULES 30)", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-row");
    expect(selectedName()).toBe("AAA Works Limited");
    fireEvent.click(within(feed("india")[1] as HTMLElement).getByText("Story i2"));
    expect(selectedName()).toBeNull();
    expect(selected()?.getAttribute("data-id")).toBe("story:i2");
    const pane = screen.getByTestId("story-pane");
    expect(pane.textContent).toContain("Story i2");
    expect(
      within(pane)
        .getByRole("link", { name: /Read the full story/ })
        .getAttribute("href"),
    ).toBe("https://news.example/i2");
    expect(pane.textContent).toContain("Orders rise."); // why it matters, for the stock it names
  });
  it("an empty section shows one short line and stays", async () => {
    show({ ...sections, news: news([]) }, { rows: [] });
    expect(await screen.findByText("No India stories today.")).toBeTruthy();
    expect(screen.getByText("No world stories today.")).toBeTruthy();
  });
  it("shows the lines too when the screen holds no news at all", async () => {
    show({ ...sections });
    expect(await screen.findByText("No world stories today.")).toBeTruthy();
  });
});

describe("Archive", () => {
  const old = story("old1", {
    title: "Budget hopes lift banks",
    published_at: "2026-12-01T10:00:00+05:30",
    stocks: [tag("AAA")],
  });
  const older = story("old2", { title: "Oil slips", published_at: "2026-11-27T10:00:00+05:30" });
  const overlays = {
    "news-days": {
      days: [
        { day: "2026-12-04", count: 1 },
        { day: "2026-12-01", count: 1 },
        { day: "2026-11-27", count: 1 },
      ],
    },
    "news.2026-12-01": { ...news([old]), as_of: "2026-12-01" },
    "news.2026-11-27": { ...news([older]), as_of: "2026-11-27" },
    "news.2026-12-04": news([story("today")]),
  };

  it("keeps a story older than 2 trading days out of Today", async () => {
    show({ ...sections, news: news([story("fresh"), old]) }, { overlays });
    await screen.findByTestId("yours-quiet"); // the held stocks have no story of their own here
    expect(feedHeadlines("india")).toEqual(["Story fresh"]);
  });

  it("lists archived days newest first with their date, and searches them", async () => {
    show({ ...sections, news: news([story("fresh")]) }, { overlays });
    await screen.findByTestId("yours-quiet"); // the held stocks have no story of their own here
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(screen.getAllByTestId("story-title")).toHaveLength(2));
    const days = [...document.querySelectorAll(".lp-group")];
    expect(days.map((d) => d.textContent)).toEqual([
      expect.stringContaining("1 Dec"),
      expect.stringContaining("27 Nov"),
    ]);
    expect(screen.queryByText("Story today")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "oil" } });
    expect(screen.getAllByTestId("story-title").map((h) => h.textContent)).toEqual(["Oil slips"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing here" } });
    expect(screen.getByTestId("archive-empty").textContent).toBe(
      "No old story matches your search.",
    );
  });

  it("opens an archived story in the pane", async () => {
    show({ ...sections, news: news([story("fresh")]) }, { overlays });
    await screen.findByTestId("yours-quiet"); // the held stocks have no story of their own here
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(screen.getAllByTestId("story-title")).toHaveLength(2));
    fireEvent.click(screen.getByText("Oil slips"));
    expect(screen.getByTestId("story-pane").textContent).toContain("Oil slips");
  });

  it("says so when the archive holds nothing", async () => {
    show({ ...sections, news: news([story("fresh")]) });
    await screen.findByTestId("yours-quiet"); // the held stocks have no story of their own here
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect((await screen.findByTestId("archive-empty")).textContent).toBe(
      "No stories in the archive yet.",
    );
  });
});

describe("Bengali", () => {
  it("speaks Bengali on the card, the toggle and the sections", async () => {
    show({ ...sections, news: news([story("a1", { stocks: [tag("AAA")] })]) }, { lang: "bn" });
    await screen.findByTestId("yours-quiet"); // the held stocks have no story of their own here
    expect(screen.getByRole("button", { name: "সর্বশেষ" })).toBeTruthy();
    expect(screen.getByTestId("card-line2").textContent).toContain("নিট");
    expect(screen.getByText("আজ বিশ্বের কোনো খবর নেই।")).toBeTruthy();
    expect(screen.getAllByText("ভালো খবর").length).toBeGreaterThan(0);
  });
});
