// Market & News as the owner approved it (#521, M-a and L1): a collapsible market card, then one card per stock we hold or watch with
// its top stories, then India and World as ranked feeds, a Latest toggle and a dated Archive with search. Every list states its order;
// an empty section shows one short line and stays. In English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import pane from "./index";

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
const ix = (name: string, close: number, change_pct: number) => ({
  name,
  close,
  change_pct,
  pe: null,
  pb: null,
  div_yield: null,
});
const sections = {
  indices: {
    as_of: "2026-12-04",
    missing_days: [],
    breadth: { advances: 1200, declines: 800, unchanged: 100 },
    indices: [
      ix("NIFTY 50", 25000, 0.5),
      ix("NIFTY BANK", 55000, -1.2),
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

const cards = () => screen.getAllByTestId("stock-card");
const names = () => cards().map((c) => within(c).getByTestId("stock-name").textContent);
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
    // indices: the biggest move (IT, +2.1) is first among the cards
    const first = within(body).getAllByTestId("index-card")[0];
    expect(first?.textContent).toContain("Nifty IT");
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

describe("your stocks (L1 cards)", () => {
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

  it("one card per stock, strongest top story first, with price, role, call and day move", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-card");
    expect(names()).toEqual(["AAA Works Limited", "BBB Works Limited", "CCC Works Limited"]);
    const a = cards()[0] as HTMLElement;
    expect(a.textContent).toContain("Held");
    expect(a.textContent).toContain("Buy");
    expect(a.textContent).toContain("+10.0%");
    expect(cards()[1]?.textContent).toContain("Watching");
  });

  it("up to 3 stories then '+N more'; a stock with none says so", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-card");
    const a = cards()[0] as HTMLElement;
    expect(headlines(a)).toEqual(["Story a1", "Story a2", "Story a3"]);
    expect(a.textContent).toContain("+1 more");
    expect(cards()[2]?.textContent).toContain("No news about this stock today.");
  });

  it("tags the first story 'Big story' only when it has the top weight", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-card");
    expect(within(cards()[0] as HTMLElement).getAllByText("Big story")).toHaveLength(1);
    expect(within(cards()[1] as HTMLElement).queryByText("Big story")).toBeNull();
  });

  it("the whole card header opens the stock", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-card");
    const link = within(cards()[0] as HTMLElement).getByRole("link", { name: /AAA Works/ });
    expect(link.getAttribute("href")).toBe("/stock?s=AAA");
  });

  it("Latest orders cards and stories by time", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findAllByTestId("stock-card");
    expect(screen.getByTestId("order-note").textContent).toBe("Sorted by: strongest story first.");
    fireEvent.click(screen.getByRole("button", { name: "Latest" }));
    expect(screen.getByTestId("order-note").textContent).toBe("Sorted by: newest story first.");
    expect(names()).toEqual(["BBB Works Limited", "AAA Works Limited", "CCC Works Limited"]);
    expect(headlines(cards()[1] as HTMLElement)).toEqual(["Story a1", "Story a2", "Story a3"]);
  });

  it("keeps a stock we hold when the watchlist screen has no row for it", async () => {
    show({ ...sections, news: news(stories) }, { rows: [row("BBB")] });
    await screen.findAllByTestId("stock-card");
    const a = names();
    expect(a).toContain("AAA");
  });
});

describe("India and World feeds", () => {
  const stories = [
    story("i1", { weight: 3, stocks: [tag("AAA")], sector: "Banks" }),
    story("i2", { weight: 1, published_at: "2026-12-04T16:00:00+05:30", stocks: [tag("ZZZ")] }),
    story("w1", { region: "world", weight: 2 }),
  ];
  it("lists each region ranked, with chips only for stocks of ours", async () => {
    show({ ...sections, news: news(stories) });
    const india = await screen.findByTestId("feed-india");
    expect(headlines(india)).toEqual(["Story i1", "Story i2"]);
    expect(india.textContent).toContain("Sorted by: strongest story first.");
    const chips = within(india).getAllByTestId("story-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["AAA Works Limited"]);
    expect(india.textContent).toContain("India · Banks");
    expect(headlines(screen.getByTestId("feed-world"))).toEqual(["Story w1"]);
  });
  it("Latest lists the feed newest first", async () => {
    show({ ...sections, news: news(stories) });
    await screen.findByTestId("feed-india");
    fireEvent.click(screen.getByRole("button", { name: "Latest" }));
    expect(headlines(screen.getByTestId("feed-india"))).toEqual(["Story i2", "Story i1"]);
  });
  it("an empty section shows one short line and stays", async () => {
    show({ ...sections, news: news([]) }, { rows: [] });
    expect((await screen.findByTestId("feed-india")).textContent).toContain(
      "No India stories today.",
    );
    expect(screen.getByTestId("feed-world").textContent).toContain("No world stories today.");
  });
  it("shows the lines too when the screen holds no news at all", async () => {
    show({ ...sections });
    expect((await screen.findByTestId("feed-world")).textContent).toContain(
      "No world stories today.",
    );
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
    await screen.findByTestId("feed-india");
    expect(headlines(screen.getByTestId("feed-india"))).toEqual(["Story fresh"]);
  });

  it("lists archived days newest first with their date, and searches them", async () => {
    show({ ...sections, news: news([story("fresh")]) }, { overlays });
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    const days = await screen.findAllByTestId("archive-day");
    expect(days.map((d) => d.textContent)).toEqual([
      expect.stringContaining("1 Dec"),
      expect.stringContaining("27 Nov"),
    ]);
    await waitFor(() => expect(screen.getAllByTestId("story-title")).toHaveLength(2));
    expect(screen.queryByText("Story today")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "oil" } });
    expect(screen.getAllByTestId("story-title").map((h) => h.textContent)).toEqual(["Oil slips"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing here" } });
    expect(screen.getByTestId("archive-empty").textContent).toBe(
      "No old story matches your search.",
    );
  });

  it("says so when the archive holds nothing", async () => {
    show({ ...sections, news: news([story("fresh")]) });
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    expect((await screen.findByTestId("archive-empty")).textContent).toBe(
      "No stories in the archive yet.",
    );
  });
});

describe("Bengali", () => {
  it("speaks Bengali on the card, the toggle and the sections", async () => {
    show({ ...sections, news: news([story("a1", { stocks: [tag("AAA")] })]) }, { lang: "bn" });
    await screen.findAllByTestId("stock-card");
    expect(screen.getByRole("button", { name: "সর্বশেষ" })).toBeTruthy();
    expect(screen.getByTestId("card-line2").textContent).toContain("নিট");
    expect(screen.getByTestId("feed-world").textContent).toContain("আজ বিশ্বের কোনো খবর নেই।");
    expect(screen.getAllByText("ভালো খবর").length).toBeGreaterThan(0);
  });
});
