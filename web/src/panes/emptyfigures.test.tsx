// v3.1 S4: a figure with no value says "not available yet" and why, in plain words, in English and Bengali; never a bare
// dash or a blank. Tested at each screen's own component with the data held back.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../areas";
import { WordsProvider } from "../words";
import type { StockView } from "./_kit/types";
import { StockTable } from "./_kit/ui";
import { Holdings } from "./portfolio/Holdings";
import { StockDetail } from "./stock/StockDetail";

vi.mock("../charts/StockChart", () => ({ StockChart: () => <div data-testid="chart" /> }));
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wordsOf = (lang: "en" | "bn") =>
  discoverWords(import.meta.glob("../words/*.json", { eager: true }) as never, lang);
const view = (node: React.ReactNode, lang: "en" | "bn" = "en") =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={wordsOf(lang)}>{node}</WordsProvider>
    </QueryClientProvider>,
  );
const serve = (routes: Record<string, unknown>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const hit = Object.entries(routes).find(([p]) => String(url).includes(p));
      return hit ? Response.json(hit[1]) : Response.json({ error: "none" }, { status: 404 });
    }),
  );
const bare = (cell: HTMLElement | null) => (cell?.textContent ?? "").trim();

describe("Holdings", () => {
  const h = (symbol: string, kind = "stock") => ({
    account: "primary",
    source: "kite",
    snapshot_at: "2026-11-26T18:00:00+05:30",
    kind,
    symbol,
    isin: null,
    quantity: 10,
    avg_price: 100,
  });
  const overview = (over: Record<string, unknown>) => ({
    holdings: [],
    quotes: [],
    calls: [],
    calls_as_of: "2026-11-27",
    outside: [],
    money: null,
    mix: null,
    ...over,
  });
  it("a stock with no call says why its chance is empty, and a holding with no price says so in value, gain and share", async () => {
    serve({
      "/api/portfolio/overview": overview({
        holdings: [h("ALFA"), h("FUND1", "mf")],
        quotes: [
          {
            symbol: "ALFA",
            name: "Alfa Works",
            sector: null,
            price: 120,
            prev_close: 100,
            price_on: "2026-11-27",
          },
        ],
      }),
    });
    view(<Holdings />);
    const table = await screen.findByTestId("holdings-table");
    await waitFor(() => expect(table.textContent).toContain("Alfa Works"));
    const rows = [...table.querySelectorAll("tbody tr")] as HTMLElement[];
    const alfa = [...(rows[0] as HTMLElement).querySelectorAll("td")];
    // The chance cell is not a bare dash: it says we have no call on it yet.
    expect(bare(alfa[4] ?? null)).toBe("no view yet");
    const fund = [...(rows[1] as HTMLElement).querySelectorAll("td")];
    for (const i of [1, 2, 3]) expect(bare(fund[i] ?? null)).toBe("fund price not shown here");
    expect(bare(fund[4] ?? null)).toBe("calls cover stocks only");
    expect(table.textContent).not.toContain("—");
  });
  it("is worded in Bengali too", async () => {
    serve({ "/api/portfolio/overview": overview({ holdings: [h("FUND1", "mf")] }) });
    view(<Holdings />, "bn");
    const table = await screen.findByTestId("holdings-table");
    expect(table.textContent).not.toMatch(/\b(pf|v3|stock)\.[a-z]/);
    expect(table.textContent).not.toContain("—");
  });
});

describe("list table", () => {
  const row = (o: Partial<StockView>): StockView => ({
    id: "X",
    name: "Xeno Ltd",
    symbol: "XENO",
    sector: "",
    exchange: "NSE",
    verdict: "watch",
    strength: 0,
    price: null,
    prev: null,
    priceOn: null,
    spark: [],
    ...o,
  });
  it("names why chance, price, today's move and sector are empty", () => {
    view(<StockTable rows={[row({})]} onPick={() => {}} cols={["sector"]} />);
    const cells = [...document.querySelectorAll("tbody td")] as HTMLElement[];
    expect(cells.map(bare).slice(2)).toEqual([
      "no view yet",
      "no price yet",
      "no move yet",
      "not known yet",
    ]);
  });
  it("a priced row with no close before it says only the move is missing", () => {
    view(
      <StockTable
        rows={[row({ price: 10, priceOn: "2026-11-27", strength: 55 })]}
        onPick={() => {}}
      />,
    );
    const cells = [...document.querySelectorAll("tbody td")] as HTMLElement[];
    expect(bare(cells[4] ?? null)).toBe("no move yet");
    expect(bare(cells[2] ?? null)).toBe("55%");
  });
});

describe("stock pane", () => {
  const head = {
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
  };
  const open = Object.fromEntries(
    ["call", "changed", "holding", "facts", "news", "similar"].map((k) => [
      `banner.stock.${k}`,
      false,
    ]),
  );
  const call = {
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
    could_rise_to: null,
    would_buy_at: null,
    sell_at_once_at: null,
    limited: false,
    sentences_json: "[]",
    similar_n: 0,
    similar_beat: 0,
    model_version: "m1",
    confidence: null,
  };
  const facts = {
    as_of: "2026-11-20",
    facts: {
      id: "NSE:DEMO",
      as_of: "2026-11-20",
      not_available: "pe|dividend_yield_pct",
      symbol: "DEMO",
      exchange: "NSE",
      name: "Demo Ltd",
      sector: "Autos",
      pe: null,
      pe_sector: null,
      pb: 2,
      dividend_yield_pct: null,
      market_cap_cr: 1000,
      sales_growth_yoy_pct: null,
      profit_growth_yoy_pct: null,
      roe_pct: null,
      roce_pct: null,
      debt_to_equity: null,
      promoter_pct: null,
      pledge_pct: null,
      sentences: [],
      figures: [],
      similar: [],
    },
  };
  const routes = {
    "/api/flags": { flags: open },
    "/api/payload/stock/DEMO/head": head,
    "/api/payload/stock/DEMO/chart": {
      key: "stock",
      symbol: "DEMO",
      section: "chart",
      as_of: "2026-11-27",
      hash: "b".repeat(64),
      body: {
        as_of: "2026-11-27",
        symbol: "DEMO",
        d: [],
        o: [],
        h: [],
        l: [],
        c: [],
        v: [],
        ma2: [],
        ma10: [],
      },
    },
    "/api/calls/DEMO": { symbol: "DEMO", calls: [call] },
    "/api/facts/DEMO": facts,
    "/api/news/stock/DEMO": { symbol: "DEMO", news: [] },
    "/api/portfolio/holdings": {
      holdings: [
        {
          account: "p",
          source: "kite",
          snapshot_at: "2026-11-26T18:00:00+05:30",
          kind: "stock",
          symbol: "DEMO",
          isin: null,
          quantity: 5,
          avg_price: 90,
        },
      ],
    },
  };
  it("the numbers table and the call levels say why a figure is empty", async () => {
    serve(routes);
    view(<StockDetail symbol="demo" />);
    const facts = await screen.findByText("Price for 1 rupee of yearly profit");
    const row = facts.closest("tr") as HTMLElement;
    expect([...row.querySelectorAll("td")].map(bare).slice(1)).toEqual([
      "not reported yet",
      "fewer than 5 similar companies",
    ]);
    // Rows the sector is not compared on say so, never a blank cell.
    const pb = (await screen.findByText("Price to book")).closest("tr") as HTMLElement;
    expect(bare(pb.querySelectorAll("td")[2] as HTMLElement)).toBe("not compared");
    const levels = await screen.findByText("It could rise to");
    expect(bare(levels.parentElement?.querySelector("dd") as HTMLElement)).toBe(
      "not available yet",
    );
    const dy = (await screen.findByText("Dividend yield")).closest("tr") as HTMLElement;
    expect(bare(dy.querySelectorAll("td")[1] as HTMLElement)).toBe("not reported yet");
    expect(document.body.textContent).not.toContain("—");
  });
  it("Bengali has every new word", async () => {
    serve(routes);
    view(<StockDetail symbol="demo" />, "bn");
    await waitFor(() =>
      expect(document.querySelector("[data-testid=stock-detail] table")).toBeTruthy(),
    );
    expect(document.body.textContent).not.toMatch(/\b(pf|v3|stock|v2)\.[a-zA-Z]/);
    expect(document.body.textContent).not.toContain("—");
  });
});
