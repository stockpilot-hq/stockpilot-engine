import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { barsOfChart, pickCall, StockDetail, verdictKey } from "./StockDetail";

vi.mock("../../charts/StockChart", () => ({
  StockChart: () => <div data-testid="chart" />,
}));
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The owner has switched the parked sections on (Admin, Screens): their own tests draw them. */
const OPEN = Object.fromEntries(
  ["changed", "holding", "facts", "results", "news", "similar"].map((k) => [
    `banner.stock.${k}`,
    false,
  ]),
);

const call = (o: Record<string, unknown>) => ({
  id: "X:1",
  symbol: "DEMO",
  exchange: "NSE",
  made_on: "2026-11-27",
  verdict: "Hold",
  chance: 0.62,
  horizon_days: 63,
  base_cases: 40,
  base_rate: 0.55,
  sell_line: 0.4,
  buy_line: 0.7,
  could_rise_to: 120,
  would_buy_at: 90,
  sell_at_once_at: 80,
  limited: false,
  sentences_json: JSON.stringify([{ key: "why", en: "Earnings are steady.", bn: "আয় স্থির।" }]),
  similar_n: 24,
  similar_beat: 15,
  model_version: "m1",
  confidence: {
    en: "Our last 24 calls like this: 15 beat the Nifty.",
    bn: "বাংলা",
  },
  ...o,
});

const story = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Story ${id}`,
  link: `https://news.example/${id}`,
  source: "Wire",
  source_count: 1,
  published_at: "2026-11-27T09:00:00+05:30",
  thumbnail: "",
  stocks: [
    {
      symbol: "DEMO",
      name: "Demo Ltd",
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

/** Requests no route answered (they get a 404). A test that expects no error on screen asserts this is empty:
 * otherwise it passes only while the 404 has not arrived yet. */
let unanswered: string[] = [];
function serve(routes: Record<string, unknown>) {
  unanswered = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const hit = Object.entries(routes).find(([p]) => String(url).endsWith(p));
      if (!hit) unanswered.push(String(url));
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
  it("draws every section from the API", async () => {
    serve({
      "/api/payload/stock/DEMO/head": {
        key: "stock",
        symbol: "DEMO",
        section: "head",
        as_of: "2026-11-27",
        hash: "a".repeat(64),
        body: {
          as_of: "2026-11-27",
          symbol: "DEMO",
          name: "Demo Ltd",
          isin: "INE000000000",
          exchange: "NSE",
          close: 100,
          prev_close: 98,
          delivery_pct: 41.2,
        },
      },
      "/api/payload/stock/DEMO/chart": {
        key: "stock",
        symbol: "DEMO",
        section: "chart",
        as_of: "2026-11-27",
        hash: "b".repeat(64),
        body: {
          as_of: "2026-11-27",
          symbol: "DEMO",
          d: ["2026-11-26", "2026-11-27"],
          o: [null, 99],
          h: [null, 101],
          l: [null, 98],
          c: [98, 100],
          v: [null, 5],
          ma2: [null, null],
          ma10: [null, null],
        },
      },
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
      "/api/payload/stock/DEMO/call": callPart({}),
      "/api/calls/DEMO": { symbol: "DEMO", calls: [call({})] },
      "/api/analyse/DEMO": {
        symbol: "DEMO",
        call: null,
        job: null,
        expected_seconds: null,
      },
      "/api/facts/DEMO": { as_of: "2026-11-20", facts: null },
      "/api/payload/stock/DEMO/results": resultsPart(),
      "/api/payload/stock/DEMO/news": newsPart([
        story("n1", { title: "Demo wins order", source: "Wire" }),
        story("n2", {
          title: "Brokers like Demo",
          source: "Daily",
          published_at: "2026-11-26T08:00:00+05:30",
        }),
      ]),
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
    // Facts have none yet: an empty state, not an error.
    await waitFor(() => expect(screen.getByTestId("stock-facts-empty")).toBeTruthy());
    // Every section has asked for its data by now; none went unanswered.
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/api/portfolio/holdings")),
      ).toBe(true),
    );
    expect(unanswered).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hides the results section for a priced stock that has no filing", async () => {
    serve({
      "/api/payload/stock/DEMO/head": {
        key: "stock",
        symbol: "DEMO",
        section: "head",
        as_of: "2026-11-27",
        hash: "a".repeat(64),
        body: {
          as_of: "2026-11-27",
          symbol: "DEMO",
          name: "Demo Ltd",
          isin: "INE000000000",
          exchange: "NSE",
          close: 100,
          prev_close: 98,
          delivery_pct: 41.2,
        },
      },
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
      "/api/flags": { flags: OPEN },
      "/api/calls/DEMO": { symbol: "DEMO", calls: [] },
      "/api/analyse/DEMO": {
        symbol: "DEMO",
        call: null,
        job: null,
        expected_seconds: null,
      },
      "/api/facts/DEMO": { as_of: null, facts: null },
    });
    show();
    await screen.findByText("Demo Ltd");
    await waitFor(() => expect(screen.getByTestId("stock-facts-empty")).toBeTruthy());
    expect(document.querySelector("[data-pane=stock-results]")).toBeNull();
    expect(screen.queryByText("Quarterly results")).toBeNull();
  });

  it("shows empty states, not errors, for a stock with no history and no call", async () => {
    serve({
      "/api/portfolio/holdings": { holdings: [] },
      "/api/portfolio/trades": { trades: [] },
      "/api/flags": { flags: OPEN },
      "/api/calls/NEW": { symbol: "NEW", calls: [] },
      "/api/analyse/NEW": {
        symbol: "NEW",
        call: null,
        job: null,
        expected_seconds: null,
      },
      "/api/facts/NEW": { as_of: null, facts: null },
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
    // No payload for the stock (it answers 404): an empty header and an empty chart, not failed ones.
    await screen.findByTestId("stock-head-empty");
    await screen.findByTestId("stock-chart-none");
    await screen.findByTestId("stock-call-none");
    expect((await screen.findByTestId("stock-facts-empty")).textContent).toContain(
      "no facts for this stock yet",
    );
    // No story names the stock: the news section is absent, title and all.
    expect(document.querySelector("[data-pane=stock-news]")).toBeNull();
    expect(screen.queryByText("In the news")).toBeNull();
    // No filing: the results section is absent too, title and all.
    expect(document.querySelector("[data-pane=stock-results]")).toBeNull();
    expect(screen.queryByText("Quarterly results")).toBeNull();
    expect(document.body.textContent).not.toContain("Nothing here today");
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/api/portfolio/holdings")),
      ).toBe(true),
    );
    expect(unanswered.sort()).toEqual([
      "/api/payload/stock/NEW/call",
      "/api/payload/stock/NEW/chart",
      "/api/payload/stock/NEW/head",
      "/api/payload/stock/NEW/news",
      "/api/payload/stock/NEW/results",
    ]); // the 404s that mean "nothing yet"
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("one failing read does not blank the others", async () => {
    serve({ "/api/flags": { flags: OPEN } });
    show();
    await screen.findByTestId("stock-head-empty");
    await screen.findByTestId("stock-call-none");
  });

  it("a stock's header and chart come from its payload, and the parked sections draw nothing and ask for nothing (the news section is live)", async () => {
    serve({
      "/api/payload/stock/DEMO/head": {
        key: "stock",
        symbol: "DEMO",
        section: "head",
        as_of: "2026-11-27",
        hash: "a".repeat(64),
        body: {
          as_of: "2026-11-27",
          symbol: "DEMO",
          name: "Demo Ltd",
          isin: "INE000000000",
          exchange: "NSE",
          close: 100,
          prev_close: 98,
          delivery_pct: 41.2,
        },
      },
      "/api/payload/stock/DEMO/chart": {
        key: "stock",
        symbol: "DEMO",
        section: "chart",
        as_of: "2026-11-27",
        hash: "b".repeat(64),
        body: {
          as_of: "2026-11-27",
          symbol: "DEMO",
          d: ["2026-11-26", "2026-11-27"],
          o: [98, 99],
          h: [99, 101],
          l: [97, 98],
          c: [98, 100],
          v: [4, 5],
          ma2: [null, null],
          ma10: [null, null],
        },
      },
      "/api/calls/DEMO": { symbol: "DEMO", calls: [] },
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
    for (const parked of ["changed", "holding", "facts", "similar"])
      expect(screen.queryByTestId(`banner-stock-${parked}`)).toBeNull();
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(
      asked.some((u) => u.includes("/api/facts/") || u.includes("/api/portfolio/holdings")),
    ).toBe(false);
    expect(asked.some((u) => u.endsWith("/api/payload/stock/DEMO/news"))).toBe(true);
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
    "/api/calls/DEMO": { symbol: "DEMO", calls: [] },
  };

  it("shows the verdict, chance, range, reasons and levels of the stock's call part", async () => {
    serve({ ...routes, "/api/payload/stock/DEMO/call": callPart({}) });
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

  it("says limited evidence when few cases stand behind the chance", async () => {
    serve({
      ...routes,
      "/api/payload/stock/DEMO/call": callPart({
        limited: true,
        base_cases: 12,
      }),
    });
    show();
    expect((await screen.findByTestId("stock-call")).textContent).toContain("Limited evidence");
  });

  it("a stock the history is too thin for gives its reason and no chance, range or levels", async () => {
    serve({
      ...routes,
      "/api/payload/stock/DEMO/call": callPart({
        verdict: "No view yet",
        chance: null,
        low: null,
        likely: null,
        high: null,
        could_rise_to: null,
        sell_at_once_at: null,
        base_rate: null,
        base_cases: 0,
        sentences: [
          {
            key: "why_none",
            en: "We do not have enough price history to give a view yet.",
            bn: "ইতিহাস নেই।",
          },
        ],
      }),
    });
    show();
    const body = (await screen.findByTestId("stock-call")).textContent ?? "";
    expect(body).toContain("We do not have enough price history to give a view yet.");
    expect(body).not.toMatch(/%|chance it beats|It could rise|range for/);
    expect(screen.queryByTestId("stock-call-range")).toBeNull();
  });

  it("the header chip is the call's verdict", async () => {
    serve({
      ...routes,
      "/api/payload/stock/DEMO/head": {
        key: "stock",
        symbol: "DEMO",
        section: "head",
        as_of: "2026-11-27",
        hash: "a".repeat(64),
        body: {
          as_of: "2026-11-27",
          symbol: "DEMO",
          name: "Demo Ltd",
          isin: "INE000000000",
          exchange: "NSE",
          close: 100,
          prev_close: 98,
          delivery_pct: 41.2,
        },
      },
      "/api/payload/stock/DEMO/call": callPart({
        verdict: "Sell",
        chance: 0.2,
      }),
    });
    show();
    await screen.findByTestId("stock-call");
    await waitFor(() => expect(document.querySelector(".sk-hl .chip.v-sell")).toBeTruthy());
  });
});

describe("helpers", () => {
  it("maps verdicts and picks the newest, shortest call", () => {
    expect(verdictKey("Hold")).toBe("keep");
    expect(verdictKey("Trim")).toBe("weak");
    expect(verdictKey("No view yet")).toBeNull();
    const a = call({ made_on: "2026-11-26", horizon_days: 63 });
    const b = call({ horizon_days: 126 });
    const c = call({ horizon_days: 63 });
    expect(pickCall([a, b, c] as never)).toBe(c);
    expect(pickCall([])).toBeNull();
  });
  it("fills a missing open, high or low from the close", () => {
    const b = barsOfChart({
      symbol: "X",
      d: ["2026-01-01"],
      o: [null],
      h: [null],
      l: [null],
      c: [5],
      v: [null],
      ma2: [null],
      ma10: [null],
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

import { holdingOf } from "./StockDetail";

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

describe("the Analyse section", () => {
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
    "/api/calls/DEMO": { symbol: "DEMO", calls: [] },
  };
  const answer = (over: Record<string, unknown>) => ({
    symbol: "DEMO",
    call: null,
    job: null,
    expected_seconds: 240,
    ...over,
  });
  const posts = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
      .map(([u]) => String(u));
  const analyseSection = async () =>
    (await screen.findByTestId("stock-analyse-body")).closest("[data-pane=stock-analyse]");

  it("with no answer yet it offers the button, and pressing it asks the Worker to start the run", async () => {
    serve({
      ...base,
      "/api/analyse/DEMO": answer({}),
      "/api/analyse/DEMO/run": { state: "queued" },
    });
    show();
    const button = await screen.findByRole("button", {
      name: "Analyse this stock",
    });
    button.click();
    await waitFor(() => expect(posts()).toEqual(["/api/analyse/DEMO/run"]));
    await screen.findByRole("button", { name: "Analysing…" });
    expect(screen.getByRole("progressbar")).toBeTruthy();
  });

  it("shows the stored answer: the call, its chance, the summary, reasons and risks, and the day", async () => {
    serve({ ...base, "/api/analyse/DEMO": answer({ call: stored }) });
    show();
    const sec = await analyseSection();
    expect(sec?.textContent).toContain("31%");
    expect(sec?.textContent).toContain("Weak trend and a plant shut for repairs.");
    expect(sec?.textContent).toContain("It fell below its average.");
    expect(sec?.textContent).toContain("A sharp rebound.");
    expect(sec?.textContent).toContain("Analysed on 3 Dec");
    expect(screen.getByRole("button", { name: "Analyse again" })).toBeTruthy();
  });

  it("a code-only answer says the model gave none", async () => {
    serve({
      ...base,
      "/api/analyse/DEMO": answer({
        call: {
          ...stored,
          source: "code",
          summary_en: null,
          summary_bn: null,
          reasons: [],
          risks: [],
          model: null,
          note: "no model token",
        },
      }),
    });
    show();
    expect((await analyseSection())?.textContent).toContain("The model gave no answer");
  });

  it("a run that is working shows the bar and no button to press", async () => {
    serve({
      ...base,
      "/api/analyse/DEMO": answer({ job: { state: "running", error: null } }),
    });
    show();
    await screen.findByRole("progressbar");
    expect(screen.getByRole("button", { name: "Analysing…" }).hasAttribute("disabled")).toBe(true);
  });
});
