// The valuation and promoter-holding cards of the stock pane (#456). Seam: the stock pane over a shard that carries (or lacks) the two Parts.
// The Parts are built to the contract's shape: no real exchange or Yahoo answer reaches a builder.
import { stockScreenName } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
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
const VALUATION = {
  as_of: "2026-12-07",
  symbol: "DEMO",
  pe: 24,
  own: { median: 15, years: 4.7, points: 20 },
  sector: { name: "Industrials", median: 12, peers: 40 },
  vs_own: "above",
  vs_sector: "above",
  stale: false,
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

describe("valuation card", () => {
  it("says in plain words where the price stands against its own past and its sector", async () => {
    show({ valuation: VALUATION });
    const text = (await screen.findByTestId("stock-valuation")).textContent ?? "";
    expect(text).toContain("24 times a year's profit");
    expect(text).toContain(
      "Dearer than usual for this company: over the past 5 years it has sat around 15 times.",
    );
    expect(text).toContain(
      "Dearer than most Industrials companies, where the middle is 12 times (40 others compared).",
    );
    expect(text).toContain("7 Dec 2026");
  });

  it("leaves out the comparison its source did not answer", async () => {
    show({ valuation: { ...VALUATION, own: null, vs_own: null, vs_sector: "below" } });
    await screen.findByTestId("stock-valuation");
    expect(screen.queryByTestId("stock-valuation-own")).toBeNull();
    expect(screen.getByTestId("stock-valuation-sector").textContent).toContain("Cheaper than most");
  });

  it("says in one line that the stock has no valuation", async () => {
    show({});
    await screen.findByText("Demo Ltd");
    await screen.findByText("Demo Ltd");
    expect(await screen.findByTestId("stock-valuation-none")).toBeTruthy();
    expect(screen.getByText("Is the price fair?")).toBeTruthy();
  });

  it("an older read says so", async () => {
    show({ valuation: { ...VALUATION, stale: true, as_of: "2026-11-30" } });
    expect((await screen.findByTestId("stock-valuation")).textContent).toContain(
      "Last read 30 Nov 2026",
    );
  });

  it("speaks Bengali as well, with no English sentence left over", async () => {
    show({ valuation: VALUATION }, "bn");
    const text = (await screen.findByTestId("stock-valuation")).textContent ?? "";
    expect(text).toContain("স্বাভাবিকের চেয়ে দামি");
    expect(text).not.toContain("Dearer");
  });
});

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

  it("says in one line that the exchange has no filing for the stock", async () => {
    show({});
    await screen.findByText("Demo Ltd");
    expect(await screen.findByTestId("stock-promoters-none")).toBeTruthy();
    expect(screen.getByText("Promoter holding", { selector: "h3" })).toBeTruthy();
  });

  it("speaks Bengali as well", async () => {
    show({ promoters: PROMOTERS }, "bn");
    const text = (await screen.findByTestId("stock-promoters")).textContent ?? "";
    expect(text).toContain("প্রবর্তকদের হাতে 51.5%");
    expect(text).not.toContain("Promoters hold");
  });
});

describe("the step line", () => {
  it("holds each share until the next quarter and fills the box between the low and the high", () => {
    expect(stepPoints([50, 52])).toBe("0.0,52.0 240.0,52.0 240.0,4.0");
    expect(stepPoints([50, 50])).toBe("0.0,28.0 240.0,28.0 240.0,28.0");
    expect(stepPoints([])).toBe("");
  });
});
