import { stockScreenName } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { barsOfChart } from "./ChartSection";
import { StockDetail } from "./StockDetail";

vi.mock("../../charts/StockChart", () => ({
  StockChart: ({ bars }: { bars: { time: string; close: number }[] }) => (
    <div
      data-testid="chart"
      data-last={`${bars[bars.length - 1]?.time} ${bars[bars.length - 1]?.close}`}
    />
  ),
}));
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
/** The clock the pane reads, set to a time of the quotes' day; timers keep running so the pane can fetch. */
const clockAt = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
};

/** The owner has switched the parked sections on (Admin, Screens): their own tests draw them. */
const OPEN = Object.fromEntries(
  ["changed", "holding", "results", "news"].map((k) => [`banner.stock.${k}`, false]),
);

const story = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Story ${id}`,
  link: `https://news.example/${id}`,
  source: "Wire",
  source_count: 1,
  published_at: "2026-11-27T09:00:00+05:30",
  thumbnail: "",
  kind: "wire",
  region: "india",
  weight: 2,
  fade: 0.5,
  slow_fade: 0.9,
  size: "small",
  sector: null,
  stocks: [
    {
      symbol: "DEMO",
      isin: "INE000DEMO00",
      name: "Demo Ltd",
      sector: "Autos",
      size: "small",
      direction: "good",
      why_en: "Orders rise.",
      why_bn: "অর্ডার বাড়ছে।",
    },
  ],
  ...over,
});

/** The `news` Part of a stock's payload (the news_feed Job): only the stories that name the stock. */
const newsPart = (stories: unknown[]) => ({
  key: "stock",
  symbol: "DEMO",
  section: "news",
  as_of: "2026-11-27",
  hash: "e".repeat(64),
  body: { as_of: "2026-11-27", symbol: "DEMO", stories },
});

/** The `results` Part of a stock's payload (the results Job): its filed quarters, newest first, and the price-to-earnings figure. */
const quarter = (
  period_end: string,
  filed_on: string,
  revenue_cr: number,
  revenue_yoy: number | null,
) => ({
  period_end,
  filed_on,
  basis: "consolidated",
  revenue_cr,
  revenue_yoy,
  profit_cr: revenue_cr / 10,
  profit_yoy: revenue_yoy,
  eps: 4.25,
});
const resultsPart = (body: Record<string, unknown> = {}) => ({
  key: "stock",
  symbol: "DEMO",
  section: "results",
  as_of: "2026-11-27",
  hash: "f".repeat(64),
  body: {
    as_of: "2026-11-27",
    symbol: "DEMO",
    quarters: [
      quarter("2026-09-30", "2026-10-20", 7350, 11.2),
      quarter("2026-06-30", "2026-07-20", 7000, null),
    ],
    valuation: {
      price: 100,
      price_on: "2026-11-27",
      eps_ttm: 17,
      pe: 5.9,
      through: "2026-09-30",
    },
    sentences: [
      {
        key: "revenue",
        en: "Revenue was in the quarter to Sep 2026, up 11%.",
        bn: "আয় বেড়েছে।",
      },
      {
        key: "pe",
        en: "The price is 6 times what it earned per share.",
        bn: "দাম ৬ গুণ।",
      },
    ],
    ...body,
  },
});

/** The `call` Part of a stock's payload (the stock_call Job). */
const callPart = (body: Record<string, unknown>) => ({
  key: "stock",
  symbol: "DEMO",
  section: "call",
  as_of: "2026-11-27",
  hash: "c".repeat(64),
  body: {
    as_of: "2026-11-27",
    symbol: "DEMO",
    verdict: "Buy",
    chance: 0.63,
    horizon_days: 63,
    months: 3,
    low: 1200,
    likely: 1330,
    high: 1500,
    could_rise_to: 1500,
    sell_at_once_at: 1200,
    up_at: 1300,
    down_at: 1100,
    base_rate: 0.55,
    base_cases: 800,
    limited: false,
    sentences: [
      {
        key: "why_buy",
        en: "Our model gives it a 63 in 100 chance.",
        bn: "আমাদের মডেল ৬৩।",
      },
      {
        key: "sell_if",
        en: "Sell at once if it falls to ₹1,200.",
        bn: "₹1,200-এ নামলে বিক্রি করুন।",
      },
    ],
    ...body,
  },
});

const HEAD = {
  as_of: "2026-11-27",
  symbol: "DEMO",
  name: "Demo Ltd",
  isin: "INE000000000",
  exchange: "NSE",
  close: 100,
  prev_close: 98,
  delivery_pct: 41.2,
};
const CHART = {
  as_of: "2026-11-27",
  symbol: "DEMO",
  d: ["2026-11-26", "2026-11-27"],
  o: [98, 99],
  h: [99, 101],
  l: [97, 98],
  c: [98, 100],
  v: [4, 5],
  ma50: [null, null],
  ma200: [null, null],
};
/** A call as the shard carries it (the history's line). */
const line = (o: Record<string, unknown>) => ({
  made_on: "2026-11-27",
  exchange: "NSE",
  horizon_days: 63,
  verdict: "Hold",
  chance: 0.62,
  could_rise_to: 120,
  sell_at_once_at: 80,
  ...o,
});

/** What the store answers for a stock: the run pointer and the stock's shard at that run, holding these stocks (by symbol). */
const shardOf = (stocks: Record<string, Record<string, unknown>>, anchor = "DEMO") => ({
  "/api/pointer/run": { run: "r1" },
  [`/api/screen/r1/${stockScreenName(anchor)}`]: {
    key: stockScreenName(anchor),
    as_of: "2026-11-27",
    hash: "s".repeat(64),
    body: {
      version: 1,
      stocks: Object.fromEntries(
        Object.entries(stocks).map(([sym, entry]) => [sym, { calls: [], ...entry }]),
      ),
    },
  },
});
const stock = (entry: Record<string, unknown>, symbol = "DEMO") =>
  shardOf({ [symbol]: entry }, symbol);

/** Requests no route answered (they get a 404). A test that expects no error on screen asserts this is empty:
 * otherwise it passes only while the 404 has not arrived yet. */
let unanswered: string[] = [];
const OWNER = {
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  money_left: null,
};
function serve(given: Record<string, unknown>) {
  const routes = { "/api/owner-data": OWNER, ...given };
  unanswered = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const hit = Object.entries(routes).find(([p]) => String(url).endsWith(p));
      // An overlay not written yet answers 404 by design: the screen stands as it is.
      if (!hit && !String(url).startsWith("/api/pointer/overlay/")) unanswered.push(String(url));
      return hit ? Response.json(hit[1]) : Response.json({ error: "none" }, { status: 404 });
    }),
  );
}
function show() {
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <StockDetail symbol="demo" />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

describe("stock pane", () => {
  it("shows the newest six stories of a stock and keeps the older ones behind one button", async () => {
    serve({
      ...stock({
        head: HEAD,
        chart: CHART,
        calls: [],
        news: newsPart(
          Array.from({ length: 14 }, (_, n) =>
            story(`n${n}`, {
              title: `Older ${n}`,
              published_at: `2026-11-${String(27 - n).padStart(2, "0")}T09:00:00+05:30`,
            }),
          ),
        ).body,
      }),
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
      "/api/owner-data": {
        watch: [],
        held: [],
        held_as_of: null,
        not_now: [],
        back_from_snooze: [],
        money_left: null,
      },
      "/api/flags": { flags: OPEN },
    });
    show();
    const news = (await screen.findByTestId("stock-news-asof")).closest("[data-pane=stock-news]");
    expect(news?.querySelectorAll("li.k-news")).toHaveLength(6);
    fireEvent.click(await screen.findByRole("button", { name: "+8 more stories today" }));
    expect(news?.querySelectorAll("li.k-news")).toHaveLength(14);
    expect(screen.queryByRole("button", { name: "+8 more stories today" })).toBeNull();
  });

  it("draws every section from one stored screen", async () => {
    serve({
      ...stock({
        head: HEAD,
        chart: CHART,
        call: callPart({}).body,
        calls: [line({})],
        results: resultsPart().body,
        news: newsPart([
          story("n1", { title: "Demo wins order", source: "Wire" }),
          story("n2", {
            title: "Brokers like Demo",
            source: "Daily",
            published_at: "2026-11-26T08:00:00+05:30",
          }),
        ]).body,
      }),
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
      "/api/owner-data": {
        watch: [],
        held: [],
        held_as_of: null,
        not_now: [],
        back_from_snooze: [],
        money_left: null,
      },
      "/api/flags": { flags: OPEN },
    });
    show();
    await screen.findByText("Demo Ltd");
    await screen.findByTestId("chart");
    expect((await screen.findByTestId("stock-call-why")).textContent).toContain(
      "Our model gives it a 63 in 100 chance.",
    );
    expect(screen.getByTestId("stock-call").textContent).toContain("63%");
    expect(await screen.findByText("Demo wins order")).toBeTruthy();
    const news = (await screen.findByTestId("stock-news-asof")).closest("[data-pane=stock-news]");
    expect(news?.textContent).toContain("Stories up to 27 Nov 2026.");
    expect(news?.textContent).toContain("Wire · 27 Nov, 9:00 am");
    expect(news?.textContent).toContain("Orders rise.");
    expect(news?.textContent).not.toContain("Demo Ltd:");
    expect(news?.querySelector("a[href='https://news.example/n2']")?.textContent).toBe(
      "Brokers like Demo",
    );
    const results = (await screen.findByTestId("stock-results-asof")).closest(
      "[data-pane=stock-results]",
    );
    expect(results?.textContent).toContain("The price is 6 times what it earned per share.");
    expect(results?.textContent).toContain("30 Sep 2026");
    expect(results?.textContent).toContain("7,350");
    expect(results?.textContent).toContain(
      "Latest quarter ended 30 Sep 2026, filed 20 Oct 2026. Price of 27 Nov 2026.",
    );
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/api/portfolio/holdings")),
      ).toBe(true),
    );
    expect(unanswered).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    // The stock's public data is one request: the shard, whatever the number of sections.
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(asked.filter((u) => u.startsWith("/api/screen/"))).toEqual([
      `/api/screen/r1/${stockScreenName("DEMO")}`,
    ]);
    expect(asked.some((u) => u.includes("/api/payload/stock/"))).toBe(false);
  });

  it("the changed section tells what moved since the call before", async () => {
    serve({
      ...stock({
        head: HEAD,
        chart: CHART,
        call: callPart({}).body,
        calls: [
          line({ made_on: "2026-11-27", verdict: "Buy", chance: 0.7 }),
          line({ made_on: "2026-11-20", verdict: "Hold", chance: 0.5 }),
        ],
      }),
      "/api/flags": { flags: OPEN },
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
    });
    show();
    const changed = (await screen.findByTestId("stock-changed")).textContent ?? "";
    expect(changed).toContain("Compared with the call of 20 Nov");
    expect(changed).toContain("Call moved from Hold to Buy");
  });

  it("a held stock the size rule trims shows Trim in its pane and in what changed, with why, as its list row does (#541)", async () => {
    const row = {
      symbol: "DEMO",
      isin: "INE000000000",
      name: "Demo Ltd",
      sector: null,
      price: 100,
      prev_close: 98,
      price_on: "2026-11-27",
      delivery_pct: null,
      spark: [],
      rank: null,
      verdict: "Hold",
      chance: 0.62,
      stop_at: 80,
      call_on: "2026-11-27",
    };
    serve({
      ...stock({
        head: HEAD,
        chart: CHART,
        call: { ...callPart({}).body, verdict: "Hold" },
        calls: [line({ made_on: "2026-11-27" }), line({ made_on: "2026-11-20" })],
      }),
      "/api/my/screen/today": {
        key: "today",
        as_of: "2026-11-27",
        built_at: "2026-11-27T16:00:00+05:30",
        hash: "t".repeat(64),
        body: { version: 1, sections: { stocks: { as_of: "2026-11-27", stocks: [row] } } },
      },
      "/api/owner-data": {
        ...OWNER,
        held: [{ symbol: "DEMO", isin: "INE000000000", quantity: 100 }],
        held_as_of: "2026-11-27",
      },
      "/api/flags": { flags: OPEN },
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
    });
    show();
    const call = await screen.findByTestId("stock-call");
    await waitFor(() => expect(call.textContent).toContain("Trim"));
    expect(call.textContent).not.toContain("Hold");
    expect(screen.getByTestId("stock-call-rule").textContent).toContain("of what you hold");
    expect((await screen.findByTestId("stock-changed")).textContent).toContain(
      "Call unchanged: Trim, 62%",
    );
  });

  it("says in one line that a priced stock has no results yet", async () => {
    serve({
      ...stock({ head: HEAD }),
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
      "/api/flags": { flags: OPEN },
    });
    show();
    await screen.findByText("Demo Ltd");
    expect(await screen.findByTestId("stock-results-none")).toBeTruthy();
    expect(screen.getByText("Quarterly results")).toBeTruthy();
  });

  it("shows empty states, not errors, for a stock the shard does not hold", async () => {
    serve({
      ...shardOf({}, "NEW"),
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
      "/api/flags": { flags: OPEN },
    });
    const words = discoverWords(
      import.meta.glob("../../words/*.json", { eager: true }) as never,
      "en",
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WordsProvider value={words}>
          <StockDetail symbol="new" />
        </WordsProvider>
      </QueryClientProvider>,
    );
    await screen.findByTestId("stock-head-empty");
    await screen.findByTestId("stock-chart-none");
    await screen.findByTestId("stock-noview");
    // Sections with no data keep their title and say so in one line.
    await screen.findByTestId("stock-news-none");
    await screen.findByTestId("stock-results-none");
    expect(document.body.textContent).not.toContain("Nothing here today");
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/api/portfolio/holdings")),
      ).toBe(true),
    );
    expect(unanswered).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a stock whose shard was never stored is unknown, not failed", async () => {
    serve({ "/api/pointer/run": { run: "r1" }, "/api/flags": { flags: OPEN } });
    show();
    await screen.findByTestId("stock-head-empty");
    await screen.findByTestId("stock-noview");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("with no screen stored, a section says it failed instead of drawing nothing", async () => {
    serve({ "/api/flags": { flags: OPEN } });
    show();
    await screen.findByTestId("stock-head-failed");
    await screen.findByTestId("stock-call-failed");
  });

  it("the parked sections draw nothing and ask for nothing (the news section is live)", async () => {
    serve({
      ...stock({ head: HEAD, chart: CHART, news: newsPart([story("n1")]).body }),
      "/api/portfolio/trades": { trades: [] },
      "/api/owner-data": {
        watch: [],
        held: [],
        held_as_of: null,
        not_now: [],
        back_from_snooze: [],
        money_left: null,
      },
      "/api/flags": { flags: {} },
    });
    show();
    expect(await screen.findByText("Demo Ltd")).toBeTruthy();
    expect(screen.getByText(/\+2\.0%/)).toBeTruthy(); // 100 against yesterday's 98
    await screen.findByTestId("chart");
    for (const parked of ["changed", "holding"])
      expect(screen.queryByTestId(`banner-stock-${parked}`)).toBeNull();
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(asked.some((u) => u.includes("/api/portfolio/holdings"))).toBe(false);
    expect(await screen.findByText("Story n1")).toBeTruthy();
  });
});

describe("the call section", () => {
  const routes = {
    "/api/flags": { flags: {} },
    "/api/portfolio/trades": { trades: [] },
    "/api/owner-data": {
      watch: [],
      held: [],
      held_as_of: null,
      not_now: [],
      back_from_snooze: [],
      money_left: null,
    },
  };

  it("shows the verdict, chance, range, reasons and levels of the stock's call part", async () => {
    serve({ ...routes, ...stock({ call: callPart({}).body }) });
    show();
    const body = (await screen.findByTestId("stock-call")).textContent ?? "";
    expect(body).toContain("Buy");
    expect(body).toContain("63%");
    expect(body).toContain(
      "Based on 800 past cases: 55 in 100 beat the Nifty over 63 trading days.",
    );
    expect(screen.getByTestId("stock-call-range").textContent).toBe(
      "Our range for 3 months: ₹1,200 to ₹1,500.",
    );
    expect(body).toContain("It could rise to₹1,500");
    expect(body).toContain("Sell at once if it falls to₹1,200");
    expect(screen.getByTestId("stock-call-why").textContent).toContain(
      "Sell at once if it falls to ₹1,200.",
    );
    expect(body).toContain("Call made on");
    expect(body).not.toContain("Limited evidence");
  });

  const viewPart = (body: Record<string, unknown> = {}) => ({
    as_of: "2026-11-26",
    symbol: "DEMO",
    call: "avoid",
    chance_pct: 35,
    code_call: "watch",
    code_chance_pct: 50,
    summary_en: "Weak: it fell below its 200 day average.",
    summary_bn: "দুর্বল: ২০০ দিনের গড়ের নিচে।",
    reasons: [{ text_en: "Sales are slowing.", text_bn: "বিক্রি কমছে।" }],
    risks: [{ text_en: "Prices can fall further.", text_bn: "দাম আরও পড়তে পারে।" }],
    two_views: true,
    model: "haiku",
    ...body,
  });

  it("shows the model's dated read beside the mechanical call, with the two views mark when they disagree", async () => {
    serve({ ...routes, ...stock({ call: callPart({}).body, view: viewPart() }) });
    show();
    const model = await screen.findByTestId("stock-model-view");
    const text = model.textContent ?? "";
    expect(text).toContain("Avoid");
    expect(text).toContain("35%");
    expect(text).toContain("Weak: it fell below its 200 day average.");
    expect(text).toContain("Sales are slowing.");
    expect(text).toContain("Prices can fall further.");
    expect(text).toContain("Read on 26 Nov");
    expect(screen.getByTestId("two-views-mark").textContent).toContain("Two views");
    // The mechanical call is still there, beside it and unchanged.
    expect(screen.getByTestId("stock-call").textContent).toContain("Buy");
    expect(screen.getByTestId("stock-call").textContent).toContain("63%");
  });

  it("draws no two views mark when the model agrees, and nothing at all for a stock the model has not read", async () => {
    serve({
      ...routes,
      ...stock({ call: callPart({}).body, view: viewPart({ call: "watch", two_views: false }) }),
    });
    show();
    expect(await screen.findByTestId("stock-model-view")).toBeTruthy();
    expect(screen.queryByTestId("two-views-mark")).toBeNull();
    cleanup();
    serve({ ...routes, ...stock({ call: callPart({}).body }) });
    show();
    await screen.findByTestId("stock-call");
    expect(screen.queryByTestId("stock-model-view")).toBeNull();
  });

  it("says limited evidence when few cases stand behind the chance", async () => {
    serve({
      ...routes,
      ...stock({ call: callPart({ limited: true, base_cases: 12 }).body }),
    });
    show();
    expect((await screen.findByTestId("stock-call")).textContent).toContain("Limited evidence");
  });

  it("a stock the history is too thin for gives its reason and no chance, range or levels", async () => {
    serve({
      ...routes,
      ...stock({
        call: callPart({
          verdict: "No view yet",
          chance: null,
          low: null,
          likely: null,
          high: null,
          could_rise_to: null,
          sell_at_once_at: null,
          up_at: null,
          down_at: null,
          base_rate: null,
          base_cases: 0,
          sentences: [
            {
              key: "why_none",
              en: "We do not have enough price history to give a view yet.",
              bn: "ইতিহাস নেই।",
            },
          ],
        }).body,
      }),
    });
    show();
    const body = (await screen.findByTestId("stock-noview")).textContent ?? "";
    expect(body).toContain("We do not have enough price history to give a view yet.");
    expect(body).not.toMatch(/%|chance it beats|It could rise|range for/);
    expect(screen.queryByTestId("stock-call-range")).toBeNull();
  });

  it("the header chip is the call's verdict", async () => {
    serve({
      ...routes,
      ...stock({ head: HEAD, call: callPart({ verdict: "Sell", chance: 0.2 }).body }),
    });
    show();
    await screen.findByTestId("stock-call");
    await waitFor(() => expect(document.querySelector(".sk-hl .chip.v-sell")).toBeTruthy());
  });
});

describe("helpers", () => {
  it("fills a missing open, high or low from the close", () => {
    const b = barsOfChart({
      symbol: "X",
      d: ["2026-01-01"],
      o: [null],
      h: [null],
      l: [null],
      c: [5],
      v: [null],
      ma50: [null],
      ma200: [null],
    });
    expect(b[0]).toMatchObject({
      open: 5,
      high: 5,
      low: 5,
      close: 5,
      volume: 0,
    });
  });
});

import { holdingOf } from "./HoldingSection";

describe("holdingOf", () => {
  const row = (
    source: string,
    quantity: number,
    avg_price: number,
    kind = "stock",
    symbol = "AAA",
  ) => ({
    account: "a",
    source,
    snapshot_at: "2026-11-27T10:00:00+05:30",
    kind,
    symbol,
    isin: null,
    quantity,
    avg_price,
  });
  it("adds the shares across accounts and averages the price paid", () => {
    const h = holdingOf([row("kite", 10, 100), row("other", 30, 200)] as never, "AAA");
    expect(h).toMatchObject({ qty: 40, avg: 175, cost: 7000 });
    expect(h?.sources.sort()).toEqual(["kite", "other"]);
  });
  it("is null for a stock not held, a fund, or nothing left", () => {
    expect(holdingOf([row("kite", 10, 100, "mf")] as never, "AAA")).toBeNull();
    expect(holdingOf([row("kite", 0, 100)] as never, "AAA")).toBeNull();
    expect(holdingOf([row("kite", 5, 100, "stock", "BBB")] as never, "AAA")).toBeNull();
  });
});

describe("overlays", () => {
  const withScreen = {
    ...stock({ head: HEAD, chart: CHART, call: callPart({}).body, calls: [line({})] }),
    "/api/portfolio/trades": { trades: [] },
    "/api/watchlist": { items: [], not_now: [] },
    "/api/flags": { flags: OPEN },
  };

  it("the prices overlay changes the shown price and the chart's last point, with no reload of the screen", async () => {
    serve({
      ...withScreen,
      "/api/pointer/overlay/prices": {
        as_of: "2026-11-27",
        prices: { DEMO: { close: 104.5, prev_close: 98 } },
      },
    });
    show();
    expect((await screen.findByText("₹104.5")).textContent).toBeTruthy();
    expect((await screen.findByTestId("chart")).getAttribute("data-last")).toBe("2026-11-27 104.5");
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(asked.filter((u) => u.startsWith("/api/screen/")).length).toBe(1);
  });

  const live = (close: number) => ({
    "/api/pointer/overlay/prices": {
      as_of: "2026-11-27",
      at: "2026-11-27T11:45:00+05:30",
      prices: { DEMO: { close, prev_close: 98 } },
    },
  });

  it("a live quote is labelled about 15 minutes delayed, with its time; the morning overlay is not", async () => {
    clockAt("2026-11-27T11:50:00+05:30");
    serve({ ...withScreen, ...live(104.5) });
    show();
    expect(await screen.findByText(/Price about 15 minutes delayed, 11:45 am\./)).toBeTruthy();
  });

  it("a stale quote is dropped: the pane shows the last close with its date", async () => {
    clockAt("2026-11-27T13:00:00+05:30");
    serve({ ...withScreen, ...live(104.5) });
    show();
    expect(await screen.findByText(/Price from 27 Nov\./)).toBeTruthy();
    expect(screen.queryByText("₹104.5")).toBeNull();
    expect(screen.queryByText(/delayed/)).toBeNull();
  });

  it("marks a live price that has crossed a level that changes our view, and says which", async () => {
    clockAt("2026-11-27T11:50:00+05:30");
    serve({ ...withScreen, ...live(1350) }); // the call's up level is 1,300
    show();
    expect(await screen.findByText("Now above ₹1,300: our view moves up.")).toBeTruthy();
    expect(screen.getByTestId("crossing-mark")).toBeTruthy();
  });

  it("does not mark a live price between the levels", async () => {
    clockAt("2026-11-27T11:50:00+05:30");
    serve({ ...withScreen, ...live(1200) });
    show();
    await screen.findByText(/Price about 15 minutes delayed/);
    expect(screen.queryByTestId("crossing-mark")).toBeNull();
  });

  it("a newer day in the overlay adds the chart's next point", async () => {
    serve({
      ...withScreen,
      "/api/pointer/overlay/prices": {
        as_of: "2026-11-28",
        prices: { DEMO: { close: 103, prev_close: 100 } },
      },
    });
    show();
    expect((await screen.findByTestId("chart")).getAttribute("data-last")).toBe("2026-11-28 103");
  });

  const recomputed = (over: Record<string, unknown>) => ({
    "/api/pointer/overlay/call.DEMO": {
      ...callPart({}).body,
      as_of: "2026-11-28",
      at: "2026-11-28T11:45:00+05:30",
      verdict: "Sell",
      chance: 0.21,
      ...over,
    },
  });

  it("a recomputed call of a later day is laid over the shard's call, with no reload of the screen", async () => {
    serve({ ...withScreen, ...recomputed({}) });
    show();
    await waitFor(() => expect(screen.getByTestId("stock-call").textContent).toContain("21%"));
    expect(screen.getByTestId("stock-call").textContent).toContain("Sell");
    expect(screen.getByTestId("stock-call").textContent).not.toContain("63%");
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(asked.filter((u) => u.startsWith("/api/screen/")).length).toBe(1);
  });

  it("a recomputed call of the shard's own day or older is ignored: the morning run is the later word", async () => {
    serve({ ...withScreen, ...recomputed({ as_of: "2026-11-27" }) });
    show();
    await waitFor(() => expect(screen.getByTestId("stock-call").textContent).toContain("63%"));
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.map(([u]) => String(u))).toContain(
        "/api/pointer/overlay/call.DEMO",
      ),
    );
    expect(screen.getByTestId("stock-call").textContent).not.toContain("21%");
  });

  it("without a prices overlay the screen's own price stands", async () => {
    serve(withScreen);
    show();
    expect(await screen.findByText(/^₹100(\.0)?$/)).toBeTruthy();
  });
});

describe("the Analyse section", () => {
  // The model view the run wrote, as the stock's overlay carries it (ADR 0023): the pane reads nothing else for it.
  const stored = {
    symbol: "DEMO",
    day: "2026-12-03",
    call: "avoid",
    chance_pct: 31,
    source: "model",
    summary_en: "Weak trend and a plant shut for repairs.",
    summary_bn: "দুর্বল ধারা।",
    reasons: [
      {
        text_en: "It fell below its average.",
        text_bn: "গড়ের নিচে নেমেছে।",
        evidence: ["call"],
      },
    ],
    risks: [{ text_en: "A sharp rebound.", text_bn: "হঠাৎ উত্থান।" }],
    model: "haiku",
    note: null,
    stored_at: "2026-12-04T08:10:00+05:30",
  };
  const OVERLAY = "/api/pointer/overlay/analyse.DEMO";
  const base = {
    "/api/flags": { flags: {} },
    "/api/portfolio/trades": { trades: [] },
    "/api/owner-data": {
      watch: [],
      held: [],
      held_as_of: null,
      not_now: [],
      back_from_snooze: [],
      money_left: null,
    },
  };
  const posts = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
      .map(([u]) => String(u));
  const analyseSection = async () =>
    (await screen.findByTestId("stock-analyse-body")).closest("[data-pane=stock-analyse]");

  it("opening the pane never reads the stored answer from the database", async () => {
    serve({ ...base, [OVERLAY]: stored });
    show();
    await analyseSection();
    const reads = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(reads.filter((u) => /\/api\/analyse\//.test(u))).toEqual([]);
  });

  it("with no overlay yet it offers the button, and pressing it asks the Worker to start the run", async () => {
    serve({ ...base, "/api/analyse/DEMO/run": { state: "queued" } });
    show();
    const button = await screen.findByRole("button", {
      name: "Analyse this stock",
    });
    button.click();
    await waitFor(() => expect(posts()).toEqual(["/api/analyse/DEMO/run"]));
    await screen.findByRole("button", { name: "Analysing…" });
    expect(screen.getByRole("progressbar")).toBeTruthy();
  });

  it("shows the model view from the overlay: the call, its chance, the summary, reasons and risks, and the day", async () => {
    serve({ ...base, [OVERLAY]: stored });
    show();
    await waitFor(async () => expect((await analyseSection())?.textContent).toContain("31%"));
    const sec = await analyseSection();
    expect(sec?.textContent).toContain("Weak trend and a plant shut for repairs.");
    expect(sec?.textContent).toContain("It fell below its average.");
    expect(sec?.textContent).toContain("A sharp rebound.");
    expect(sec?.textContent).toContain("Analysed on 3 Dec");
    expect(screen.getByRole("button", { name: "Analyse again" })).toBeTruthy();
  });

  it("a code-only answer says the model gave none", async () => {
    serve({
      ...base,
      [OVERLAY]: {
        ...stored,
        source: "code",
        summary_en: null,
        summary_bn: null,
        reasons: [],
        risks: [],
        model: null,
        note: "no model token",
      },
    });
    show();
    await waitFor(async () =>
      expect((await analyseSection())?.textContent).toContain("The model gave no answer"),
    );
  });

  it("the bar stays and the button is off until an overlay stored after the press arrives", async () => {
    // The tests' clock stands at 27 Nov 2026: the overlay served first is a day older.
    const older = { ...stored, stored_at: "2026-11-26T10:00:00+05:30" };
    serve({ ...base, [OVERLAY]: older, "/api/analyse/DEMO/run": { state: "queued" } });
    const real = globalThis.fetch;
    let pressed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") pressed = true;
        if (pressed && String(url).endsWith(OVERLAY))
          return Response.json({
            ...stored,
            summary_en: "Read after the press.",
            stored_at: "2999-01-01T00:00:00+05:30",
          });
        return real(url, init);
      }),
    );
    show();
    (await screen.findByRole("button", { name: "Analyse again" })).click();
    await screen.findByRole("progressbar");
    // The bar looks again for the overlay every few seconds while it waits.
    await waitFor(
      async () => expect((await analyseSection())?.textContent).toContain("Read after the press."),
      { timeout: 9000 },
    );
    // The new answer ends the wait: no bar, and the button is back.
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("button", { name: "Analyse again" }).hasAttribute("disabled")).toBe(
      false,
    );
  }, 15_000);

  it("an overlay stored before the press does not end the wait", async () => {
    const older = { ...stored, stored_at: "2026-11-26T10:00:00+05:30" };
    serve({ ...base, [OVERLAY]: older, "/api/analyse/DEMO/run": { state: "queued" } });
    show();
    (await screen.findByRole("button", { name: "Analyse again" })).click();
    await screen.findByRole("progressbar");
    expect(screen.getByRole("button", { name: "Analysing…" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("numbers, facts and filings (#442)", () => {
  const NUMBERS = {
    as_of: "2026-12-07",
    symbol: "DEMO",
    market_cap_cr: 50000,
    week52: { low: 80, high: 120 },
    stale: false,
  };
  const FACTS = {
    as_of: "2026-12-07",
    symbol: "DEMO",
    sector: "Industrials",
    industry: "Machinery",
    about: "Makes widgets for factories.",
    insiders_pct: 52,
    stale: false,
  };
  const FILINGS = {
    as_of: "2026-11-26",
    symbol: "DEMO",
    filings: [
      {
        id: "f1",
        kind: "dividend",
        headline: "Demo Ltd: Dividend of Rs 2 a share",
        url: "https://nse.example/f1",
        disclosed_at: "2026-11-26T17:30:00+05:30",
        source: "nse",
      },
    ],
  };
  const RANK = { as_of: "2026-11-27", symbol: "DEMO", rank: 3, of: 500, score: 0.9, flags: [] };
  const quiet = {
    "/api/flags": { flags: OPEN },
    "/api/portfolio/trades": { trades: [] },
    "/api/owner-data": {
      watch: [],
      held: [],
      held_as_of: null,
      not_now: [],
      back_from_snooze: [],
      money_left: null,
    },
  };

  it("a large stock's numbers grid is filled, each figure's date in its meaning", async () => {
    serve({
      ...stock({
        head: HEAD,
        chart: CHART,
        numbers: NUMBERS,
        rank: RANK,
        results: resultsPart().body,
      }),
      ...quiet,
    });
    show();
    const card = await screen.findByTestId("numbers-grid");
    const text = card.textContent ?? "";
    expect(text).toContain("₹50,000 crore");
    expect(text).toContain("41%");
    expect(text).toContain("3 of 500");
    expect(text).toContain("6x");
    expect(text).toContain("₹80");
    expect(text).toContain("₹120");
    expect(screen.getByTestId("stock-range-marker").getAttribute("style")).toContain("left: 50%");
    const row = within(card).getByText("Market value").closest(".kr") as Element;
    fireEvent.mouseEnter(row);
    expect(screen.getByTestId("numbers-meaning").textContent).toContain("As of 7 Dec 2026");
  });

  it("a red-flagged stock shows its warning signs in plain words; a clean one has no risks card", async () => {
    serve({
      ...stock({ head: HEAD, chart: CHART, rank: { ...RANK, flags: ["thin", "volume"] } }),
      ...quiet,
    });
    show();
    const risks = (await screen.findByTestId("stock-risks")).textContent ?? "";
    expect(risks).toContain("hard to buy or sell");
    expect(risks).toContain("ten times the usual");
    expect(risks).not.toContain("extra-watch");
  });

  it("an unflagged stock draws no risks card", async () => {
    serve({ ...stock({ head: HEAD, chart: CHART, rank: RANK }), ...quiet });
    show();
    await screen.findByTestId("numbers-grid");
    expect(screen.queryByTestId("stock-risks")).toBeNull();
    expect(screen.queryByText("Warning signs")).toBeNull();
  });

  it("an SME stock with nothing to put in a card still shows each section with one line", async () => {
    serve({
      ...stock({ head: { ...HEAD, delivery_pct: null }, chart: CHART }),
      ...quiet,
    });
    show();
    await screen.findByText("Demo Ltd");
    await screen.findByTestId("chart");
    expect(await screen.findByTestId("stock-facts-none")).toBeTruthy();
    expect(await screen.findByTestId("stock-filings-none")).toBeTruthy();
    expect(screen.queryByTestId("stock-facts")).toBeNull();
    expect(screen.getByText("What the company is")).toBeTruthy();
  });

  it("the facts card says what the company is, and the filings list is its own announcements", async () => {
    serve({
      ...stock({ head: HEAD, chart: CHART, facts: FACTS, filings: FILINGS }),
      ...quiet,
    });
    show();
    const facts = (await screen.findByTestId("stock-facts")).textContent ?? "";
    expect(facts).toContain("Makes widgets for factories.");
    expect(facts).toContain("Industrials");
    expect(facts).toContain("Machinery");
    expect(facts).toContain("52%");
    expect(facts).toContain("7 Dec 2026");
    const filings = await screen.findByTestId("stock-filings");
    expect(filings.textContent).toContain("Dividend of Rs 2 a share");
    expect(filings.textContent).toContain("26 Nov");
    expect(filings.querySelector("a[href='https://nse.example/f1']")).toBeTruthy();
  });

  it("one plain sentence sits under the chart", async () => {
    serve({ ...stock({ head: HEAD, chart: CHART }), ...quiet });
    show();
    const say = (await screen.findByTestId("stock-chart-say")).textContent ?? "";
    expect(say).toBe("Up 2% since 26 Nov, and at its high.");
  });

  it("follows the v10 order: chart, numbers, our view, facts", async () => {
    serve({
      ...stock({
        head: HEAD,
        chart: CHART,
        call: callPart({}).body,
        calls: [line({})],
        numbers: NUMBERS,
        facts: FACTS,
      }),
      ...quiet,
    });
    show();
    const chart = await screen.findByTestId("chart");
    const numbers = await screen.findByTestId("numbers-grid");
    const call = await screen.findByTestId("stock-call");
    const facts = await screen.findByTestId("stock-facts");
    const before = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(chart, numbers)).toBe(true);
    expect(before(numbers, call)).toBe(true);
    expect(before(call, facts)).toBe(true);
  });
});
