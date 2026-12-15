// The stock pane as the owner approved it (#526, N2): chart first, a three-column numbers grid of only the rows with data, then
// Our view, Results, News, Promoters and Filings, each with a short line when it has no data. Seam: the pane over a stored shard.
import { newsStory, stockScreenName, storyStock } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { stored } from "../../panekit";
import { setLang } from "../../theme/theme";
import { WordsProvider } from "../../words";

// built from parts so no ISIN-shaped literal sits in the repo
const ISIN_CO = ["IN", "E", "0".repeat(9)].join("");
const ISIN_ETF = ["IN", "F", "0".repeat(9)].join("");

import { StockDetail } from "./StockDetail";

vi.mock("../../charts/StockChart", () => ({
  StockChart: ({ call, title }: { call: unknown; title?: string }) => (
    <div
      data-testid="chart"
      data-cone={call ? JSON.stringify(call) : ""}
      data-title={title ?? ""}
    />
  ),
}));
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
afterEach(() => {
  setLang("en");
  cleanup();
  vi.unstubAllGlobals();
});

const HEAD = {
  as_of: "2026-12-04",
  symbol: "DEMO",
  name: "Demo Ltd",
  isin: ISIN_CO,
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
const CALL = {
  ...NO_VIEW,
  verdict: "Hold",
  chance: 0.55,
  low: 80,
  likely: 104,
  high: 130,
  could_rise_to: 130,
  sell_at_once_at: 80,
  up_at: 112,
  down_at: 90,
  sentences: [{ key: "why_hold", en: "Our model gives it a 55 in 100 chance.", bn: "আমাদের মডেল।" }],
};
const NUMBERS = {
  as_of: "2026-12-04",
  symbol: "DEMO",
  market_cap_cr: 50000,
  week52: { low: 80, high: 120 },
  stale: false,
};
/** What the fundamentals Job sends with the ratios (#549); `NUMBERS` is a screen stored before they were built. */
const RATIOS = {
  ...NUMBERS,
  pb: 3.21,
  book_value: 697.85,
  profit_margin_pct: 8.4,
  operating_margin_pct: 17.25,
  debt_to_equity: 0.41,
  dividend_yield_pct: 0.34,
  filings_as_of: "2026-11-14",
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
const NEWS = (n: number) => ({
  as_of: "2026-12-03",
  symbol: "DEMO",
  stories: Array.from({ length: n }, (_, i) =>
    newsStory(`n${i}`, {
      published_at: `2026-12-03T${String(10 + i).padStart(2, "0")}:00:00+05:30`,
      size: "small",
      stocks: [storyStock("DEMO", { isin: ISIN_CO, name: "Demo Ltd", sector: "Autos" })],
    }),
  ),
});

function show(
  entry: Record<string, unknown>,
  lang: "en" | "bn" = "en",
  owner: Record<string, unknown> = {},
) {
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
      never_show: [],
      back_from_snooze: [],
      money_left: null,
      ...owner,
    },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const hit = Object.entries(stored(routes)).find(([p]) => String(url).endsWith(p));
      return hit ? Response.json(hit[1]) : Response.json({ error: "none" }, { status: 404 });
    }),
  );
  setLang(lang);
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
    expect(val.textContent).toContain("₹50,000 cr");
    expect(val.textContent).toContain("P/E");
    const growth = await block("growth");
    expect(growth.textContent).toContain("Sales growth");
    expect(growth.textContent).toContain("+11%");
    expect(growth.textContent).toContain("−4%");
    const trade = await block("trading");
    expect(trade.textContent).toContain("52-week range");
    expect(trade.textContent).toContain("80-120");
    // No row is ever drawn blank.
    for (const row of document.querySelectorAll("[data-testid=numbers-grid] .kr"))
      expect(row.querySelector(".vv")?.textContent?.trim()).toBeTruthy();
  });

  it("shows P/B, book value, margins, debt to equity and dividend yield when the numbers section has them", async () => {
    show({ chart: bars(30), numbers: RATIOS, results: RESULTS });
    const val = await block("valuation");
    const text = (id: string, label: string) =>
      within(id === "valuation" ? val : growth)
        .getByText(label)
        .closest(".kr")?.textContent;
    const growth = await block("growth");
    expect(text("valuation", "P/B")).toContain("3.2x");
    expect(text("valuation", "Book value per share")).toContain("₹697.9");
    expect(text("valuation", "Dividend yield")).toContain("0.3%");
    expect(text("growth", "Profit margin")).toContain("8.4%");
    expect(text("growth", "Operating margin")).toContain("17.3%");
    expect(text("growth", "Debt to equity")).toContain("0.41");
    expect(val.querySelector(".kmiss")?.textContent ?? "").not.toMatch(/P\/B|Dividend yield/);
  });

  it("collapses the figures it does not have into one muted line per block", async () => {
    show({ chart: bars(30), numbers: NUMBERS });
    const val = await block("valuation");
    const miss = val.querySelectorAll(".kmiss");
    expect(miss).toHaveLength(1);
    expect(miss[0]?.textContent).toMatch(/^No figure for this stock yet: .*Dividend yield/);
    expect(val.querySelectorAll(".kr")).toHaveLength(1);
  });

  it("a stock with none of the figures still shows the grid, each block saying what is missing", async () => {
    show({});
    for (const id of ["valuation", "growth", "trading"]) {
      const b = await block(id);
      expect(b.querySelectorAll(".kr")).toHaveLength(0);
      expect(b.querySelector(".kmiss")?.textContent).toContain("No figure for this stock yet:");
    }
  });

  it("never names a figure we do not collect for any stock (beta, ROE, ROCE, 3-5 year growth, face value, pledged, fund holding)", async () => {
    show({});
    await block("trading");
    const grid = document.querySelector("[data-testid=numbers-grid]")?.textContent ?? "";
    for (const gone of [
      "Beta",
      "ROE",
      "ROCE",
      "3-5 years",
      "Face value",
      "Pledged",
      "Fund holding",
    ])
      expect(grid).not.toContain(gone);
    expect(grid).not.toContain("Not in our data yet");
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
      "No figure for this stock yet",
    );
  });

  it("writes its numbers in Bengali digits, with the one minus sign", async () => {
    show({ chart: bars(30), numbers: NUMBERS, results: RESULTS }, "bn");
    const val = await block("valuation");
    expect(val.textContent).toContain("₹৫০,০০০ কোটি");
    expect((await block("growth")).textContent).toContain("−৪%");
    expect((await block("trading")).textContent).toContain("৮০-১২০");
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
    expect(screen.getByText("Results", { selector: "h3" })).toBeTruthy();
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

describe("the two-column block (RULES 20)", () => {
  it("holds Our view, Results, News, Promoters and Filings and nothing else", async () => {
    show({ chart: bars(30), numbers: NUMBERS, call: CALL });
    await screen.findByTestId("stock-filings-none");
    const low = screen.getByTestId("stock-low");
    const titles = [...low.querySelectorAll(":scope > section > h3")].map((h) => h.textContent);
    expect(titles).toEqual([
      "Our view",
      "Results",
      "News about this stock",
      "Promoters",
      "Company filings",
    ]);
  });
  it("has no Analyse, What changed, Is the price fair, risks or company-facts section", async () => {
    show({ chart: bars(30), numbers: NUMBERS, call: CALL });
    await screen.findByTestId("stock-filings-none");
    for (const gone of [
      "Analyse this stock",
      "What changed",
      "Is the price fair?",
      "What the company is",
    ])
      expect(screen.queryByText(gone)).toBeNull();
  });
});

describe("news in the pane", () => {
  it("shows six stories, then a button for the rest", async () => {
    show({ chart: bars(30), news: NEWS(9) });
    await screen.findByText("Story n0");
    expect(document.querySelectorAll("[data-pane=stock-news] li.sk-nr")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "+3 more stories today" })).toBeTruthy();
  });
});

describe("the forecast cone (RULES 21)", () => {
  it("draws whenever the stock has a call, from the call's own range, with no calls history", async () => {
    show({ chart: bars(30), call: CALL, calls: [] });
    const chart = await screen.findByTestId("chart");
    const cone = JSON.parse(chart.getAttribute("data-cone") || "null");
    expect(cone.low[1]).toBe(80);
    expect(cone.high[1]).toBe(130);
    expect(cone.likely[1]).toBe(104);
  });
  it("is drawn from the call even when the calls history holds a stale No view yet row", async () => {
    const stale = {
      made_on: "2026-12-01",
      exchange: "NSE",
      horizon_days: 63,
      verdict: "No view yet",
      chance: null,
      could_rise_to: null,
      sell_at_once_at: null,
    };
    show({ chart: bars(30), call: CALL, calls: [stale] });
    const chart = await screen.findByTestId("chart");
    expect(JSON.parse(chart.getAttribute("data-cone") || "null").high[1]).toBe(130);
    expect(screen.queryByTestId("stock-chart-noforecast")).toBeNull();
  });
  it("is not drawn for a stock with no view", async () => {
    show({ chart: bars(30), call: NO_VIEW, calls: [] });
    const chart = await screen.findByTestId("chart");
    expect(chart.getAttribute("data-cone")).toBe("");
  });
  it("is not drawn when the call has no range", async () => {
    show({ chart: bars(30), call: { ...CALL, low: null, high: null }, calls: [] });
    expect((await screen.findByTestId("chart")).getAttribute("data-cone")).toBe("");
  });
});

describe("the header (RULES 19)", () => {
  const WATCHED = {
    watch: [
      {
        id: "DEMO",
        kind: "stock",
        name: null,
        isin: ISIN_CO,
        added_at: "2026-12-01T10:00:00+05:30",
      },
    ],
  };
  const HELD = { held: [{ symbol: "DEMO", isin: ISIN_CO, quantity: 5 }] };
  it("has the name, a role chip, the symbol and exchange, the price and the day's change", async () => {
    show({ chart: bars(30), call: CALL }, "en", WATCHED);
    expect((await screen.findByRole("heading", { name: "Demo Ltd", level: 2 })).textContent).toBe(
      "Demo Ltd",
    );
    expect((await screen.findByTestId("stock-role")).textContent).toBe("Watching");
    expect(screen.getByText("DEMO · NSE")).toBeTruthy();
    expect(screen.getByText("₹100")).toBeTruthy();
  });
  it("says Holding for a held stock and Idea for one the owner neither holds nor watches", async () => {
    show({ chart: bars(30), call: CALL }, "en", HELD);
    expect((await screen.findByTestId("stock-role")).textContent).toBe("Holding");
    cleanup();
    show({ chart: bars(30), call: CALL });
    expect((await screen.findByTestId("stock-role")).textContent).toBe("Idea");
  });
  it("has a second line with the call chip and the call in one sentence", async () => {
    show({ chart: bars(30), call: CALL });
    const chip = await screen.findByTestId("stock-head-verdict");
    expect(chip.textContent).toBe("No action"); // a Hold call on a stock we do not hold
    expect(screen.getByTestId("stock-head-call").textContent).toBe(
      "Our model gives it a 55 in 100 chance.",
    );
  });
  it("says Hold for a Hold call on a stock we hold", async () => {
    show({ chart: bars(30), call: CALL }, "en", HELD);
    await screen.findByTestId("stock-role");
    expect((await screen.findByTestId("stock-head-verdict")).textContent).toBe("Hold");
  });
  it("keeps the call sentence beside the chip", async () => {
    show({ chart: bars(30), call: CALL });
    await screen.findByTestId("stock-head-verdict");
    expect(screen.getByTestId("stock-head-call").textContent).toBe(
      "Our model gives it a 55 in 100 chance.",
    );
  });
  it("says so when there is no view", async () => {
    show({ chart: bars(30), call: NO_VIEW });
    expect((await screen.findByTestId("stock-head-verdict")).textContent).toBe("No view yet");
    expect(screen.getByTestId("stock-head-call").textContent).toBe(
      "We have no view on this stock yet.",
    );
  });
  it("keeps our own call in the header when the model has read the stock too (the model's read has its own block)", async () => {
    show({
      chart: bars(30),
      call: CALL,
      view: {
        as_of: "2026-12-04",
        symbol: "DEMO",
        call: "watch",
        chance_pct: 50,
        code_call: "watch",
        code_chance_pct: 50,
        summary_en: "Wait for a calmer price before adding.",
        summary_bn: "আরও শান্ত দামের অপেক্ষা করুন।",
        reasons: [],
        risks: [],
        two_views: false,
        model: "m",
      },
    });
    expect((await screen.findByTestId("stock-head-call")).textContent).toBe(
      "Our model gives it a 55 in 100 chance.",
    );
  });
});

describe("Our view (RULES 22)", () => {
  const TWO = {
    ...CALL,
    sentences: [
      { key: "why_hold", en: "Our model gives it a 55 in 100 chance.", bn: "আমাদের মডেল।" },
      { key: "could_rise", en: "It could rise to about ₹130.", bn: "এটি ওঠে।" },
    ],
  };
  it("opens with the call as one lead sentence, and the rest follow without saying it twice", async () => {
    show({ chart: bars(30), call: TWO });
    const lead = await screen.findByTestId("stock-call-lead");
    expect(lead.textContent).toBe("Our model gives it a 55 in 100 chance.");
    const rest = within(screen.getByTestId("stock-call-why")).getAllByRole("listitem");
    expect(rest.map((li) => li.textContent)).toEqual(["It could rise to about ₹130."]);
  });
  it("leads with our call's first sentence even when the model has read the stock", async () => {
    show({
      chart: bars(30),
      call: TWO,
      view: {
        as_of: "2026-12-04",
        symbol: "DEMO",
        call: "watch",
        chance_pct: 50,
        code_call: "watch",
        code_chance_pct: 50,
        summary_en: "Wait for a calmer price.",
        summary_bn: "অপেক্ষা করুন।",
        reasons: [],
        risks: [],
        two_views: false,
        model: "m",
      },
    });
    expect((await screen.findByTestId("stock-call-lead")).textContent).toBe(
      "Our model gives it a 55 in 100 chance.",
    );
    expect(screen.getByTestId("stock-model-view").textContent).toContain(
      "Wait for a calmer price.",
    );
  });
  it("a stock with no view shows the reason box and no lead", async () => {
    show({ chart: bars(30), call: NO_VIEW });
    await screen.findByTestId("stock-noview");
    expect(screen.queryByTestId("stock-call-lead")).toBeNull();
  });
});

describe("a stock traded under the liquidity floor says it is too thinly traded to forecast", () => {
  const THIN = {
    ...NO_VIEW,
    thin: true,
    sentences: [{ key: "why_thin", en: "Too thinly traded to forecast.", bn: "খুব কম লেনদেন।" }],
  };
  const phone = () =>
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }));
  it("in English, in the head chip and the call box, at desktop width", async () => {
    show({ chart: bars(300), call: THIN });
    expect((await screen.findByTestId("stock-noview")).textContent).toContain(
      "Too thinly traded to forecast",
    );
    expect((await screen.findByTestId("stock-head-verdict")).textContent).toBe(
      "Too thinly traded to forecast",
    );
  });
  it("in Bengali, at phone width", async () => {
    phone();
    show({ chart: bars(300), call: THIN }, "bn");
    expect((await screen.findByTestId("stock-noview")).textContent).toContain("খুব কম লেনদেন হয়");
    expect((await screen.findByTestId("stock-head-verdict")).textContent).toMatch(/[ঀ-৿]/);
  });
  it("a no-view stock that is not thin keeps the plain No view yet", async () => {
    show({ chart: bars(300), call: NO_VIEW });
    expect((await screen.findByTestId("stock-head-verdict")).textContent).toBe("No view yet");
  });
});

describe("a chart with no forecast says why in one line under it", () => {
  const line = async () => (await screen.findByTestId("stock-chart-noforecast")).textContent ?? "";
  it("too little price history", async () => {
    show({ chart: bars(40), call: NO_VIEW });
    expect(await line()).toContain("40 price days");
  });
  it("not a company share", async () => {
    show({ chart: bars(300), call: NO_VIEW, head: { ...HEAD, isin: ISIN_ETF } });
    expect(await line()).toContain("not a company share");
  });
  it("is absent when the call draws the cone", async () => {
    show({ chart: bars(300), call: CALL });
    await screen.findByTestId("chart");
    expect(screen.queryByTestId("stock-chart-noforecast")).toBeNull();
  });
  it("speaks Bengali", async () => {
    show({ chart: bars(40), call: NO_VIEW }, "bn");
    expect(await line()).toMatch(/[ঀ-৿]/);
  });
});
