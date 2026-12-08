// The stock pane as the owner approved it (#526, N2): chart first, a three-column numbers grid of only the rows with data, then
// Our view, Results, News, Promoters and Filings, each with a short line when it has no data. Seam: the pane over a stored shard.
import { stockScreenName } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { StockDetail } from "./StockDetail";

vi.mock("../../charts/StockChart", () => ({ StockChart: () => <div data-testid="chart" /> }));
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const HEAD = {
  as_of: "2026-12-04",
  symbol: "DEMO",
  name: "Demo Ltd",
  isin: "INE000000000",
  exchange: "NSE",
  close: 100,
  prev_close: 98,
  delivery_pct: null,
};
const bars = (n: number) => {
  const d = Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2026, 11, 4) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10),
  );
  const flat = d.map(() => 100);
  return {
    as_of: "2026-12-04",
    symbol: "DEMO",
    d,
    o: flat,
    h: flat,
    l: flat,
    c: flat,
    v: d.map(() => 10),
    ma50: d.map(() => null),
    ma200: d.map(() => null),
  };
};
const NO_VIEW = {
  as_of: "2026-12-04",
  symbol: "DEMO",
  verdict: "No view yet",
  chance: null,
  horizon_days: 63,
  months: 3,
  low: null,
  likely: null,
  high: null,
  could_rise_to: null,
  sell_at_once_at: null,
  up_at: null,
  down_at: null,
  base_rate: null,
  base_cases: 0,
  limited: false,
  sentences: [],
};
const NUMBERS = {
  as_of: "2026-12-04",
  symbol: "DEMO",
  market_cap_cr: 50000,
  week52: { low: 80, high: 120 },
  stale: false,
};
const RESULTS = {
  as_of: "2026-12-04",
  symbol: "DEMO",
  quarters: [
    {
      period_end: "2026-09-30",
      filed_on: "2026-10-20",
      basis: "consolidated",
      revenue_cr: 7350,
      revenue_yoy: 11.2,
      profit_cr: 735,
      profit_yoy: -4,
      eps: 4.25,
    },
  ],
  valuation: { price: 100, price_on: "2026-12-04", eps_ttm: 17, pe: 5.9, through: "2026-09-30" },
  sentences: [],
};
const FILINGS = {
  as_of: "2026-12-03",
  symbol: "DEMO",
  filings: [
    {
      id: "f1",
      kind: "dividend",
      headline: "Dividend of Rs 2 a share",
      url: "https://nse.example/f1",
      disclosed_at: "2026-12-03T17:30:00+05:30",
      source: "nse",
    },
  ],
};
const story = (id: string, n: number) => ({
  id,
  title: `Story ${id}`,
  link: `https://news.example/${id}`,
  source: "Wire",
  source_count: 1,
  published_at: `2026-12-03T${String(10 + n).padStart(2, "0")}:00:00+05:30`,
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
});
const NEWS = (n: number) => ({
  as_of: "2026-12-03",
  symbol: "DEMO",
  stories: Array.from({ length: n }, (_, i) => story(`n${i}`, i)),
});

function show(entry: Record<string, unknown>, lang: "en" | "bn" = "en") {
  const name = stockScreenName("DEMO");
  const routes: Record<string, unknown> = {
    "/api/pointer/run": { run: "r1" },
    [`/api/screen/r1/${name}`]: {
      key: name,
      as_of: "2026-12-04",
      hash: "s".repeat(64),
      body: { version: 1, stocks: { DEMO: { calls: [], head: HEAD, ...entry } } },
    },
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
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const hit = Object.entries(routes).find(([p]) => String(url).endsWith(p));
      return hit ? Response.json(hit[1]) : Response.json({ error: "none" }, { status: 404 });
    }),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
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
const block = async (id: string) => await screen.findByTestId(`numbers-${id}`);

describe("the numbers grid", () => {
  it("has three blocks and shows only the rows that have data", async () => {
    show({ chart: bars(30), numbers: NUMBERS, results: RESULTS });
    const val = await block("valuation");
    expect(val.textContent).toContain("Market value");
    expect(val.textContent).toContain("₹50,000 crore");
    expect(val.textContent).toContain("P/E");
    const growth = await block("growth");
    expect(growth.textContent).toContain("Sales growth");
    expect(growth.textContent).toContain("+11%");
    expect(growth.textContent).toContain("-4%");
    const trade = await block("trading");
    expect(trade.textContent).toContain("52-week range");
    expect(trade.textContent).toContain("₹80");
    // No row is ever drawn blank.
    for (const row of document.querySelectorAll("[data-testid=numbers-grid] .kr"))
      expect(row.querySelector(".vv")?.textContent?.trim()).toBeTruthy();
  });

  it("collapses the figures it does not have into one muted line per block", async () => {
    show({ chart: bars(30), numbers: NUMBERS });
    const val = await block("valuation");
    const miss = val.querySelectorAll(".kmiss");
    expect(miss).toHaveLength(1);
    expect(miss[0]?.textContent).toMatch(/^Not in our data yet: .*Dividend yield/);
    expect(val.querySelectorAll(".kr")).toHaveLength(1);
  });

  it("a stock with none of the figures still shows the grid, each block saying what is missing", async () => {
    show({});
    for (const id of ["valuation", "growth", "trading"]) {
      const b = await block(id);
      expect(b.querySelectorAll(".kr")).toHaveLength(0);
      expect(b.querySelector(".kmiss")?.textContent).toContain("Not in our data yet:");
    }
  });

  it("hovering a row says in plain words what the number means", async () => {
    show({ chart: bars(30), numbers: NUMBERS });
    const meaning = await screen.findByTestId("numbers-meaning");
    expect(meaning.textContent).toContain("Hover a row");
    const row = within(await block("valuation"))
      .getByText("Market value")
      .closest(".kr");
    fireEvent.mouseEnter(row as Element);
    expect(meaning.textContent).toContain("The price of the whole company");
  });

  it("draws the 52-week mark where the price sits", async () => {
    show({ chart: bars(30), numbers: NUMBERS });
    const mark = await screen.findByTestId("stock-range-marker");
    expect(mark.getAttribute("style")).toContain("left: 50%");
  });

  it("speaks Bengali with no English key or sentence left over", async () => {
    show({ chart: bars(30), numbers: NUMBERS }, "bn");
    await block("valuation");
    expect(document.body.textContent).not.toMatch(/\bstock\.[a-zA-Z]/);
    expect(document.querySelector("[data-testid=numbers-grid]")?.textContent).not.toContain(
      "Not in our data yet",
    );
  });
});

describe("a stock with no view", () => {
  it("says why, and still shows the chart, results, news and filings", async () => {
    show({
      chart: bars(40),
      call: { ...NO_VIEW, sentences: [{ key: "why_none", en: "Too little history.", bn: "কম।" }] },
      results: RESULTS,
      news: NEWS(2),
      filings: FILINGS,
    });
    const box = await screen.findByTestId("stock-noview");
    expect(box.textContent).toContain("No view yet");
    expect(box.textContent).toContain("Too little history.");
    expect(await screen.findByTestId("chart")).toBeTruthy();
    expect(await screen.findByTestId("stock-results-table")).toBeTruthy();
    expect(await screen.findByText("Story n0")).toBeTruthy();
    expect(await screen.findByTestId("stock-filings")).toBeTruthy();
    expect(screen.queryByTestId("stock-call")).toBeNull();
  });

  it("names the days of prices held when the call gives no sentence", async () => {
    show({ chart: bars(40), call: NO_VIEW });
    expect((await screen.findByTestId("stock-noview")).textContent).toContain(
      "We hold only 40 price days",
    );
  });

  it("with no call at all still gives a reason", async () => {
    show({ chart: bars(400) });
    expect((await screen.findByTestId("stock-noview")).textContent).toContain("No view yet");
  });
});

describe("sections without data", () => {
  it("each says so in one short line and keeps its title", async () => {
    show({ chart: bars(30) });
    for (const id of ["results", "news", "promoters", "filings"]) {
      const none = await screen.findByTestId(`stock-${id}-none`);
      expect(none.textContent?.length).toBeGreaterThan(5);
      expect(none.textContent?.length).toBeLessThan(80);
    }
    expect(screen.getByText("Quarterly results")).toBeTruthy();
  });

  it("a section with data shows it and no none line", async () => {
    show({ chart: bars(30), results: RESULTS, news: NEWS(1), filings: FILINGS });
    await screen.findByTestId("stock-results-table");
    expect(screen.queryByTestId("stock-results-none")).toBeNull();
    expect(screen.queryByTestId("stock-news-none")).toBeNull();
    expect(screen.queryByTestId("stock-filings-none")).toBeNull();
  });
});

describe("the pane order", () => {
  it("is chart, numbers, then Our view, Results, News, Promoters, Filings", async () => {
    show({ chart: bars(30), numbers: NUMBERS, call: NO_VIEW });
    await screen.findByTestId("stock-noview");
    await screen.findByTestId("stock-filings-none");
    const ids = [
      "chart",
      "numbers-grid",
      "stock-noview",
      "stock-results-none",
      "stock-news-none",
      "stock-promoters-none",
      "stock-filings-none",
    ].map((i) => screen.getByTestId(i));
    ids.slice(1).forEach((el, i) => {
      const prev = ids[i] as Element;
      expect(Boolean(prev.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
        true,
      );
    });
  });
});

describe("news in the pane", () => {
  it("shows six stories, then a button for the rest", async () => {
    show({ chart: bars(30), news: NEWS(9) });
    await screen.findByText("Story n0");
    expect(document.querySelectorAll("[data-pane=stock-news] li.k-news")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "+3 more stories today" })).toBeTruthy();
  });
});
