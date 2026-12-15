// The list and pane page every list tab shares: top row selected, arrows and j/k step, the Back strip leaves the full page,
// and the rows show the prices overlay when it is of the screen's day or later.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit";
import { WordsProvider } from "../../words";
import { ListPage } from "./ListPage";
import type { StockView } from "./types";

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
  vi.useRealTimers();
});
/** The clock the page reads, set to a time of the quotes' day; timers keep running so the page can fetch. */
const clockAt = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
};

const stock = (n: number, over: Partial<StockView> = {}): StockView => ({
  id: `S${n}`,
  name: `Stock ${n}`,
  symbol: `S${n}`,
  sector: "",
  exchange: "NSE",
  verdict: "buy",
  strength: 60,
  price: 100 + n,
  prev: 100 + n,
  priceOn: "2026-12-03",
  ...over,
});

function mount(rows: StockView[], extra: Record<string, unknown> = {}) {
  const base = screenAnswers({}, undefined);
  vi.stubGlobal("fetch", async (u: string) =>
    String(u) in extra ? Response.json(extra[String(u)]) : base(u),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <ListPage
          live
          plain
          eyebrow="Test"
          title="Test list"
          sub=""
          rows={rows}
          chips={[]}
          groupOf={() => ({ id: "g", label: "Group", cls: "r-buy" })}
          groupOrder={["g"]}
          empty="none"
          detail={{
            of: (st) => <p>{`Detail of ${st.symbol}`}</p>,
            bySymbol: (symbol) => <p>{`Detail of ${symbol}`}</p>,
          }}
        />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

const list = () => screen.getByRole("navigation", { name: "Test list" });
const current = () => within(list()).getAllByRole("button", { current: true });
const press = (key: string) => fireEvent.keyDown(window, { key });
const page = () => document.querySelector(".lp")?.getAttribute("data-open");

it("selects the top row on open", async () => {
  mount([stock(1), stock(2), stock(3)]);
  await screen.findAllByText("Stock 1");
  expect(current()).toHaveLength(1);
  expect(current()[0]?.textContent).toContain("Stock 1");
});

it("steps with the arrow keys and with j and k, and stops at the ends", async () => {
  mount([stock(1), stock(2), stock(3)]);
  await screen.findAllByText("Stock 1");
  press("j");
  expect(current()[0]?.textContent).toContain("Stock 2");
  press("ArrowDown");
  expect(current()[0]?.textContent).toContain("Stock 3");
  press("j");
  expect(current()[0]?.textContent).toContain("Stock 3");
  press("k");
  expect(current()[0]?.textContent).toContain("Stock 2");
  press("ArrowUp");
  press("k");
  expect(current()[0]?.textContent).toContain("Stock 1");
});

it("does not step while the owner types in a field", async () => {
  mount([stock(1), stock(2)]);
  await screen.findAllByText("Stock 1");
  const input = document.body.appendChild(document.createElement("input"));
  fireEvent.keyDown(input, { key: "j" });
  expect(current()[0]?.textContent).toContain("Stock 1");
  input.remove();
});

it("opens the full page on a click, and the Back strip and Esc return to the list", async () => {
  mount([stock(1), stock(2)]);
  await screen.findAllByText("Stock 1");
  expect(page()).toBe("list");
  fireEvent.click(within(list()).getByText("Stock 2"));
  expect(page()).toBe("pane");
  fireEvent.click(screen.getByRole("button", { name: /Back/ }));
  expect(page()).toBe("list");
  fireEvent.click(within(list()).getByText("Stock 1"));
  expect(page()).toBe("pane");
  press("Escape");
  expect(page()).toBe("list");
});

it("shows the prices overlay's price in the rows when it is of the screen's day or later", async () => {
  mount([stock(1, { price: 101, prev: 100 }), stock(2)], {
    "/api/pointer/overlay/prices": {
      as_of: "2026-12-04",
      prices: { S1: { close: 150, prev_close: 120 } },
    },
  });
  await within(list()).findByText(/150/);
  expect(within(list()).queryByText(/101/)).toBeNull();
  expect(within(list()).getByText(/102/)).toBeTruthy(); // no overlay entry: the screen's own
});

const quote = (prices: Record<string, { close: number; prev_close: number | null }>) => ({
  "/api/pointer/overlay/prices": { as_of: "2026-12-04", at: "2026-12-04T11:45:00+05:30", prices },
});

it("says the rows' prices are about 15 minutes delayed, with the time, when a row shows a live quote", async () => {
  clockAt("2026-12-04T11:50:00+05:30");
  mount([stock(1, { price: 101, prev: 100 })], quote({ S1: { close: 150, prev_close: 120 } }));
  expect(await screen.findByText("Prices about 15 minutes delayed, 11:45 am.")).toBeTruthy();
  expect(screen.queryByText(/close of/)).toBeNull();
});

it("does not say delayed when no row has a live quote: the rows show the last close with its date", async () => {
  clockAt("2026-12-04T11:50:00+05:30");
  mount([stock(1, { price: 101 })], quote({ OTHER: { close: 150, prev_close: 120 } }));
  expect(await screen.findByText("Prices are the close of 3 Dec.")).toBeTruthy();
  expect(screen.queryByText(/delayed/)).toBeNull();
});

it("says which rows are not live when only some are", async () => {
  clockAt("2026-12-04T11:50:00+05:30");
  mount([stock(1), stock(2)], quote({ S1: { close: 150, prev_close: 120 } }));
  expect(await screen.findByText("Prices about 15 minutes delayed, 11:45 am.")).toBeTruthy();
  expect(screen.getByText("Stocks without a live quote show the close of 3 Dec.")).toBeTruthy();
});

it("shows the last close and its date when the live quote has gone stale", async () => {
  clockAt("2026-12-04T13:00:00+05:30"); // 75 minutes after the quote: runs have been failing
  mount([stock(1, { price: 101, prev: 100 })], quote({ S1: { close: 150, prev_close: 120 } }));
  expect(await screen.findByText("Prices are the close of 3 Dec.")).toBeTruthy();
  expect(within(list()).getByText(/101/)).toBeTruthy();
  expect(within(list()).queryByText(/150/)).toBeNull();
  expect(screen.queryByText(/delayed/)).toBeNull();
});

it("marks a stock whose live price has crossed a level that changes our view, and says which", async () => {
  clockAt("2026-12-04T11:50:00+05:30");
  mount(
    [
      stock(1, { levels: { up_at: 120, down_at: 90 } }),
      stock(2, { levels: { up_at: 120, down_at: 90 } }),
      stock(3, { levels: { up_at: 120, down_at: 90 } }),
    ],
    quote({
      S1: { close: 121, prev_close: 118 },
      S2: { close: 85, prev_close: 95 },
      S3: { close: 100, prev_close: 99 },
    }),
  );
  const marks = await within(list()).findAllByTestId("crossing-mark");
  expect(marks).toHaveLength(2);
  expect(within(list()).getByText("Now above ₹120: our view moves up.")).toBeTruthy();
  expect(within(list()).getByText("Now below ₹90: our view moves down.")).toBeTruthy();
});

it("does not mark a stock when the quote is stale, or when the price is only the close", async () => {
  clockAt("2026-12-04T13:00:00+05:30");
  mount(
    [stock(1, { levels: { up_at: 120, down_at: 90 } })],
    quote({ S1: { close: 121, prev_close: 118 } }),
  );
  await screen.findByText("Prices are the close of 3 Dec.");
  expect(screen.queryByTestId("crossing-mark")).toBeNull();
});

it("keeps the screen's price when the overlay is of an older day", async () => {
  mount([stock(1, { price: 101 })], {
    "/api/pointer/overlay/prices": {
      as_of: "2026-12-01",
      prices: { S1: { close: 150, prev_close: 120 } },
    },
  });
  await screen.findAllByText("Stock 1");
  await new Promise((r) => setTimeout(r, 50));
  expect(within(list()).queryByText(/150/)).toBeNull();
  expect(within(list()).getByText(/101/)).toBeTruthy();
});

it("draws the detail the page is given for the selected row, and follows the arrow keys", async () => {
  mount([stock(1), stock(2)]);
  await screen.findAllByText("Stock 1");
  expect(screen.getByText("Detail of S1")).toBeTruthy();
  press("j");
  expect(screen.getByText("Detail of S2")).toBeTruthy();
});
