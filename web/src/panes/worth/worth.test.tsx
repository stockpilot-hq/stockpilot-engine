// Worth following: the two real counts, two groups from the top 10, and the banner when no list exists yet.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import pane from "./index";

window.matchMedia ??= ((q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as never) as never;
vi.mock("../../charts/StockChart", () => ({ StockChart: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const call = (verdict: string) =>
  ({
    id: "x",
    symbol: "X",
    exchange: "NSE",
    made_on: "2026-11-27",
    verdict,
    chance: 0.6,
    horizon_days: 63,
    base_cases: 1,
    base_rate: 0.5,
    sell_line: 0.3,
    buy_line: 0.6,
    could_rise_to: null,
    would_buy_at: null,
    sell_at_once_at: null,
    limited: false,
    sentences_json: "[]",
    similar_n: 0,
    similar_beat: 0,
    model_version: "t",
    confidence: null,
  }) as never;
const r = (symbol: string, position: number, verdict: string | null) => ({
  id: `top10:${symbol}`,
  list: "top10",
  symbol,
  exchange: "NSE",
  position,
  reasons_json: JSON.stringify([{ key: "rank", en: `Ranked ${position}.`, bn: "১" }]),
  updated_at: "2026-11-28T10:00:00+05:30",
  name: `name ${symbol}`,
  sector: null,
  spark: [],
  price: 10,
  prev_close: 9,
  price_on: "2026-11-27",
  call: verdict ? call(verdict) : null,
});

function mount(answer: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => Response.json(u.startsWith("/api/flags") ? { flags: {} } : answer)),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  const C = pane.Component;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <C />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

it("shows the real counts and the top 10 in two groups, with no chips or table switch", async () => {
  mount({
    counts: { analysed: 1834, passed: 212, as_of: "2026-11-27" },
    lists: [
      {
        list: "top10",
        updated_at: "2026-11-28T10:00:00+05:30",
        rows: [r("AAA", 1, "Buy"), r("BBB", 2, null)],
      },
    ],
  });
  expect(
    await screen.findByText(/1,834 stocks analysed, 212 passed our checks, the best 2 shown/),
  ).toBeTruthy();
  expect((await screen.findByTestId("asof")).textContent).toMatch(/^List as of .*10:00 am$/);
  expect(screen.getByText("Closest to a buy")).toBeTruthy();
  expect(screen.getByText("Worth watching")).toBeTruthy();
  expect(screen.queryByText("Table")).toBeNull();
});

it("says it is being built when there is no list and no count", async () => {
  mount({ counts: null, lists: [] });
  expect(await screen.findByTestId("banner-worth")).toBeTruthy();
});
