// The valuation and promoter-holding cards of the stock pane (#456). Seam: the stock pane over a shard that carries (or lacks) the two Parts.
// The Parts are built to the contract's shape: no real exchange or Yahoo answer reaches a builder.
import { stockScreenName } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { stored } from "../../panekit";
import { setLang } from "../../theme/theme";
import { WordsProvider } from "../../words";
import { stepPoints } from "./PromotersSection";
import { StockDetail } from "./StockDetail";

vi.mock("../../charts/StockChart", () => ({ StockChart: () => <div data-testid="chart" /> }));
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
  isin: "INE000000000",
  exchange: "NSE",
  close: 100,
  prev_close: 98,
  delivery_pct: null,
};
const PROMOTERS = {
  as_of: "2026-09-30",
  symbol: "DEMO",
  quarters: [
    { period_end: "2026-03-31", promoter_pct: 52 },
    { period_end: "2026-06-30", promoter_pct: 52.5 },
    { period_end: "2026-09-30", promoter_pct: 51.5 },
  ],
  change_pp: -1,
};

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
      never_show: [],
      back_from_snooze: [],
      money_left: null,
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

describe("promoter holding card", () => {
  it("shows the newest share, the change on the quarter before, and each quarter", async () => {
    show({ promoters: PROMOTERS });
    const card = await screen.findByTestId("stock-promoters");
    const text = card.textContent ?? "";
    expect(text).toContain("Promoters hold 51.5% (quarter to 30 Sep 2026).");
    expect(text).toContain("Down 1.0 points on the quarter before.");
    expect(text).toContain("52.5%");
    expect(card.querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByTestId("stock-promoters-line")).toBeTruthy();
  });

  it("with one quarter there is no line and no change to report", async () => {
    show({ promoters: { ...PROMOTERS, quarters: [PROMOTERS.quarters[2]], change_pp: null } });
    const text = (await screen.findByTestId("stock-promoters")).textContent ?? "";
    expect(text).toContain("Only one quarter is on record so far.");
    expect(screen.queryByTestId("stock-promoters-line")).toBeNull();
  });

  it("draws no line when the share never moved: a flat line says nothing the sentence does not", async () => {
    const flat = PROMOTERS.quarters.map((q) => ({ ...q, promoter_pct: 48 }));
    show({ promoters: { ...PROMOTERS, quarters: flat, change_pp: 0 } });
    await screen.findByTestId("stock-promoters");
    expect(screen.queryByTestId("stock-promoters-line")).toBeNull();
  });

  it("says in one line that the exchange has no filing for the stock", async () => {
    show({});
    await screen.findByText("Demo Ltd");
    expect(await screen.findByTestId("stock-promoters-none")).toBeTruthy();
    expect(screen.getByText("Promoters", { selector: "h3" })).toBeTruthy();
  });

  it("speaks Bengali as well", async () => {
    show({ promoters: PROMOTERS }, "bn");
    const text = (await screen.findByTestId("stock-promoters")).textContent ?? "";
    expect(text).toContain("প্রবর্তকদের হাতে ৫১.৫%");
    expect(text).not.toContain("Promoters hold");
  });
});

describe("the step line", () => {
  it("holds each share until the next quarter and fills the box between the low and the high", () => {
    expect(stepPoints([50, 52])).toBe("0,52 240,52 240,4");
    expect(stepPoints([50, 50])).toBe("0,28 240,28 240,28");
    expect(stepPoints([])).toBe("");
  });
});

describe("an ETF is not a company (#549)", () => {
  const ETF_FACTS = {
    as_of: "2026-12-04",
    symbol: "DEMO",
    kind: "etf",
    sector: null,
    industry: null,
    about: null,
    insiders_pct: null,
    stale: false,
  };
  const NUMBERS = {
    as_of: "2026-12-04",
    symbol: "DEMO",
    market_cap_cr: null,
    week52: { low: 80, high: 120 },
    stale: false,
  };

  it("hides the results and promoters sections, title and all, rather than showing them empty", async () => {
    show({ facts: ETF_FACTS, numbers: NUMBERS });
    await screen.findByTestId("numbers-grid");
    await screen.findByText("Demo Ltd");
    expect(screen.queryByText("Results", { selector: "h3" })).toBeNull();
    expect(screen.queryByText("Promoters", { selector: "h3" })).toBeNull();
    expect(screen.queryByTestId("stock-results-none")).toBeNull();
    expect(screen.queryByTestId("stock-promoters-none")).toBeNull();
  });

  it("keeps the trading block of the numbers and drops the valuation and growth blocks", async () => {
    show({ facts: ETF_FACTS, numbers: NUMBERS });
    await screen.findByTestId("numbers-grid");
    expect(screen.getByTestId("numbers-trading").textContent).toContain("80-120");
    expect(screen.queryByTestId("numbers-valuation")).toBeNull();
    expect(screen.queryByTestId("numbers-growth")).toBeNull();
    expect(document.body.textContent).not.toContain("Promoter");
  });

  it("leaves the sections that are not about a company alone", async () => {
    show({ facts: ETF_FACTS, numbers: NUMBERS });
    expect(await screen.findByTestId("stock-news-none")).toBeTruthy();
    expect(await screen.findByTestId("stock-filings-none")).toBeTruthy();
  });

  it("a company, or a stock whose facts are not built yet, keeps every section and its empty line", async () => {
    show({ facts: { ...ETF_FACTS, kind: "stock", sector: "Autos" } });
    expect(await screen.findByTestId("stock-results-none")).toBeTruthy();
    expect(await screen.findByTestId("stock-promoters-none")).toBeTruthy();
    expect(screen.getByTestId("numbers-valuation")).toBeTruthy();
    cleanup();
    show({});
    expect(await screen.findByTestId("stock-results-none")).toBeTruthy();
    expect(screen.getByTestId("numbers-growth")).toBeTruthy();
  });
});
