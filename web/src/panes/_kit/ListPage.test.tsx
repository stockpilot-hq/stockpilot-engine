// The list and pane page every list tab shares: top row selected, arrows and j/k step, the Back strip leaves the full page,
// and the rows show the prices overlay when it is of the screen's day or later.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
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
});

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
  spark: [],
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
        />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

const list = () => screen.getByRole("navigation", { name: "Test list" });
const current = () => within(list()).getAllByRole("button", { current: true });
const press = (key: string) => fireEvent.keyDown(window, { key });
const page = () => document.querySelector(".sk-lp")?.getAttribute("data-full");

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

it("says the rows' prices are about 15 minutes delayed, with the time, when the overlay is a live quote", async () => {
  mount([stock(1, { price: 101, prev: 100 })], {
    "/api/pointer/overlay/prices": {
      as_of: "2026-12-04",
      at: "2026-12-04T11:45:00+05:30",
      prices: { S1: { close: 150, prev_close: 120 } },
    },
  });
  expect(await screen.findByText("Prices about 15 minutes delayed, 11:45 am.")).toBeTruthy();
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
