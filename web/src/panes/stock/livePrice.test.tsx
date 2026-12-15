// Live price across screens: the stock head, the chart, a list row and a News card show the same price for the same stock at the same
// moment, whichever screen draws it. One bundle, one prices overlay, one clock.
import {
  marketNews,
  marketScreen,
  newsStory,
  stockListRow,
  stockScreenName,
  storyStock,
  watchlistScreen,
} from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit";
import { WordsProvider } from "../../words";
import { ListPage } from "../_kit/ListPage";
import type { StockView } from "../_kit/types";
import market from "../market";

vi.mock("../../charts/StockChart", () => ({
  StockChart: ({ bars }: { bars: { time: string; close: number }[] }) => (
    <div data-testid="chart" data-last={bars[bars.length - 1]?.close} />
  ),
}));
window.matchMedia ??= ((q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as never) as never;
beforeEach(() => window.history.replaceState({}, "", "/market"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const DAY = "2026-12-04";
const line = (close: number, prev_close: number) => ({
  close,
  prev_close,
  delivery_pct: 40,
  price_on: DAY,
  verdict: "Buy",
  chance: 0.7,
  call_on: DAY,
});
const bundle = {
  key: "bundle",
  as_of: DAY,
  hash: "0".repeat(8),
  body: { version: 1, stocks: { AAA: line(110, 100), BBB: line(51, 50) } },
};
const shard = {
  key: stockScreenName("AAA"),
  as_of: DAY,
  hash: "s".repeat(64),
  body: {
    version: 1,
    stocks: {
      AAA: {
        calls: [],
        head: { symbol: "AAA", name: "AAA Mills", isin: "INE000AAA000", exchange: "NSE" },
        chart: {
          as_of: DAY,
          symbol: "AAA",
          d: ["2026-12-03", DAY],
          o: [98, 99],
          h: [99, 111],
          l: [97, 98],
          c: [100, 110],
          v: [4, 5],
          ma50: [null, null],
          ma200: [null, null],
        },
      },
    },
  },
};
const owner = {
  watch: ["AAA", "BBB"].map((id) => ({
    id,
    kind: "stock",
    name: null,
    isin: `INE000${id}000`,
    added_at: "2026-11-01T10:00:00+05:30",
  })),
  held: [],
  held_as_of: null,
  not_now: [],
  never_show: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
};
const prices = {
  "/api/pointer/overlay/prices": {
    as_of: DAY,
    at: "2026-12-04T11:45:00+05:30",
    prices: { AAA: { close: 120, prev_close: 100 }, BBB: { close: 49.5, prev_close: 50 } },
  },
};

function mountAt(iso: string, ui: ReactNode, overlays = prices) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
  const answer = screenAnswers(
    {
      bundle,
      [stockScreenName("AAA")]: shard,
      market: marketScreen({
        news: marketNews([
          newsStory("a1", { weight: 3, stocks: [storyStock("AAA")] }),
          newsStory("b1", { weight: 2, stocks: [storyStock("BBB")] }),
        ]),
      }),
      // BBB has no row on the watchlist screen: its card is known by name alone
      watchlist: watchlistScreen({
        as_of: DAY,
        stocks: [stockListRow("AAA", { price: 105, prev_close: 100, price_on: DAY })],
      }),
    },
    owner,
    {},
  );
  vi.stubGlobal("fetch", async (u: string) =>
    u in overlays ? Response.json(overlays[u as keyof typeof overlays]) : answer(u),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>{ui}</WordsProvider>
    </QueryClientProvider>,
  );
}

const part = (row: HTMLElement, name: string) =>
  row.querySelector(`[data-part=${name}]`)?.textContent;
const cardOf = (symbol: string) =>
  screen.getAllByTestId("stock-row").find((r) => part(r, "symbol") === symbol) as HTMLElement;

it("shows one price and one move for a stock in the News card, the stock head and the chart; a card known by name alone gets it too", async () => {
  const C = market.Component;
  mountAt("2026-12-04T11:50:00+05:30", <C />);
  await waitFor(() => expect(part(cardOf("AAA"), "price")).toBe("₹120"));
  const card = cardOf("AAA");
  expect(part(card, "move")).toBe("+20.0%");
  const detail = document.querySelector("[data-testid=stock-detail]") as HTMLElement;
  await waitFor(() => expect(detail.querySelector(".sk-price")?.textContent).toBe("₹120"));
  expect(detail.querySelector(".sk-pmv")?.textContent).toBe("+20.0%");
  expect((await screen.findByTestId("chart")).getAttribute("data-last")).toBe("120");
  expect(part(cardOf("BBB"), "price")).toBe("₹49.5"); // no list row for it: the bundle's line and the quote
  expect(part(cardOf("BBB"), "move")).toBe("−1.0%");
});

it("shows the same price in a list row as in the head: the quote, then the close once it is stale", async () => {
  const row = (): StockView => ({
    id: "AAA",
    name: "AAA Mills",
    symbol: "AAA",
    sector: "",
    exchange: "NSE",
    verdict: "buy",
    strength: 60,
    price: 105,
    prev: 100,
    priceOn: "2026-12-03",
  });
  const page = (
    <ListPage
      live
      plain
      eyebrow="Test"
      title="Test list"
      sub=""
      rows={[row()]}
      chips={[]}
      groupOf={() => ({ id: "g", label: "Group", cls: "r-buy" })}
      groupOrder={["g"]}
      empty="none"
      detail={{ of: () => <p>pane</p>, bySymbol: () => <p>pane</p> }}
    />
  );
  mountAt("2026-12-04T11:50:00+05:30", page);
  const list = () => screen.getByRole("navigation", { name: "Test list" });
  await waitFor(() => expect(within(list()).getByText("₹120")).toBeTruthy());
  cleanup();
  mountAt("2026-12-04T13:00:00+05:30", page); // the quote is over 40 minutes old
  await waitFor(() => expect(within(list()).getByText("₹110")).toBeTruthy());
});
