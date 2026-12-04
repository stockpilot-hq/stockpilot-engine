// The Watchlist reads /api/watchlist and writes stars and Hide through the API; every state draws.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import pane from "./index";
import { addedLine, stockRows, verdictOf } from "./rows";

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

const call = (verdict: string, chance: number | null) =>
  ({
    id: "AAA:2026-11-27:1",
    symbol: "AAA",
    exchange: "NSE",
    made_on: "2026-11-27",
    verdict,
    chance,
    horizon_days: 63,
    base_cases: 40,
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
const item = (
  id: string,
  kind: "stock" | "fund",
  c: never | null = null,
  rank: number | null = null,
) => ({
  id,
  kind,
  name: id.toLowerCase(),
  added_at: "2026-11-01T10:00:00+05:30",
  price: kind === "stock" ? 123.4 : null,
  prev_close: kind === "stock" ? 120 : null,
  price_on: kind === "stock" ? "2026-11-27" : null,
  sector: null,
  spark: [],
  call: c,
  delivery_pct: null,
  rank,
});

describe("rows", () => {
  it("maps every verdict to a group", () => {
    const v = ["Sell", "Weak", "Hold", "Watch", "Buy", "Trim", "No view yet"].map((x) =>
      verdictOf(call(x, null)),
    );
    expect(v).toEqual(["sell", "weak", "keep", "watch", "buy", "weak", "watch"]);
    expect(verdictOf(null)).toBe("watch");
  });
  it("carries the momentum rank into the row and keeps the answer's order, which is rank order", () => {
    const rows = stockRows({
      items: [item("BBB", "stock", null, 2), item("AAA", "stock", null, 9), item("ZZZ", "stock")],
      not_now: [],
    });
    expect(rows.map((r) => [r.id, r.rank])).toEqual([
      ["BBB", 2],
      ["AAA", 9],
      ["ZZZ", null],
    ]);
  });
  it("leaves funds out of the stock rows and shows a missing chance as empty", () => {
    const rows = stockRows({
      items: [item("AAA", "stock", call("Buy", 0.62)), item("BBB", "stock"), item("F1", "fund")],
      not_now: [],
    });
    expect(rows.map((r) => [r.id, r.strength])).toEqual([
      ["AAA", 62],
      ["BBB", 0],
    ]);
  });
});

function mount(answer: unknown, status = 200) {
  const fetchMock = vi.fn(async (_u: string, _i?: RequestInit) =>
    status === 200 ? Response.json(answer) : Response.json({ error: "x" }, { status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  const C = pane.Component;
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <C />
      </WordsProvider>
    </QueryClientProvider>,
  );
  return { fetchMock, view };
}

describe("Watchlist pane", () => {
  it("says so when nothing is watched", async () => {
    mount({ items: [], not_now: [] });
    expect(await screen.findByText(/Nothing on the watchlist yet/)).toBeTruthy();
  });

  it("draws stocks, a fund and a hidden stock from the answer", async () => {
    mount({
      items: [item("AAA", "stock", call("Buy", 0.62)), item("F1", "fund"), item("CCC", "stock")],
      not_now: [
        {
          symbol: "CCC",
          until: "2026-12-20T10:00:00+05:30",
          created_at: "2026-11-20T10:00:00+05:30",
        },
      ],
    });
    expect((await screen.findAllByText("aaa")).length).toBeGreaterThan(0);
    expect(screen.getByTestId("asof").textContent).toMatch(/^List as of .*10:00 am$/);
    expect(screen.getByText("f1")).toBeTruthy();
    expect(screen.getByText("ccc")).toBeTruthy(); // in Hidden for now
    expect(screen.getByText("Back from snooze")).toBeTruthy();
  });

  it("lists a stock with no call in the order the answer gives (rank order) and says its rank", async () => {
    mount({
      items: [item("BBB", "stock", null, 2), item("AAA", "stock", null, 9), item("ZZZ", "stock")],
      not_now: [],
    });
    await screen.findAllByText("bbb");
    const rows = screen.getAllByRole("button").filter((b) => b.classList.contains("lrow"));
    expect(rows.map((b) => b.textContent?.match(/bbb|aaa|zzz/)?.[0])).toEqual([
      "bbb",
      "aaa",
      "zzz",
    ]);
    expect(screen.getByText(/Momentum rank 2/)).toBeTruthy();
    expect(screen.getByText(/Momentum rank 9/)).toBeTruthy();
    expect(screen.queryByText(/Momentum rank null/)).toBeNull();
  });

  it("removing a star deletes it through the API", async () => {
    const { fetchMock } = mount({ items: [item("AAA", "stock", call("Buy", 0.62))], not_now: [] });
    fireEvent.click(await screen.findByLabelText("Watch this stock"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u, i]) => u === "/api/watchlist/AAA" && i?.method === "DELETE"),
      ).toBe(true),
    );
  });

  it("shows the failed state with Try again", async () => {
    mount(null, 500);
    expect(await screen.findByText("Try again")).toBeTruthy();
  });
});

describe("date added and move since", () => {
  const withClose = (close: number | null) => ({
    ...item("AAA", "stock", call("Buy", 0.62)),
    added_close: close,
  });
  it("works the move from the close on the day it was added", () => {
    expect(addedLine(withClose(100) as never)).toEqual({ day: "2026-11-01", move: 23.4 });
    expect(addedLine(withClose(null) as never).move).toBeNull();
    expect(addedLine({ ...withClose(100), price: null } as never).move).toBeNull();
  });

  const run = (flags: Record<string, boolean>, close: number | null = 100) => {
    const answer = { items: [withClose(close)], not_now: [] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => Response.json(u.startsWith("/api/flags") ? { flags } : answer)),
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
  };
  it("is hidden until the owner switches the section on", async () => {
    run({});
    expect((await screen.findAllByText("aaa")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("wl-added")).toBeNull();
  });
  it("shows the date and the move once switched on", async () => {
    run({ "banner.watchlist.added": false });
    const line = await screen.findByTestId("wl-added");
    expect(line.textContent).toContain("Added 1 Nov");
    expect(line.textContent).toContain("+23.4% since added");
  });
  it("says why there is no move when we hold no close from the day it was added", async () => {
    run({ "banner.watchlist.added": false }, null);
    const line = await screen.findByTestId("wl-added");
    expect(line.textContent).toContain("Added 1 Nov");
    expect(line.textContent).toContain("No price from that day");
    expect(line.textContent).not.toContain("since added");
  });
});

describe("price columns", () => {
  const priced = (over: Record<string, unknown>) => ({
    ...item("AAA", "stock", call("Buy", 0.62)),
    delivery_pct: 54.5,
    ...over,
  });
  it("maps the delivery share into the row, empty when we hold none", () => {
    const rows = stockRows({
      items: [priced({}), priced({ id: "BBB", delivery_pct: null }), item("CCC", "stock")] as never,
      not_now: [],
    });
    expect(rows.map((r) => r.delivery)).toEqual([54.5, null, null]);
  });
  it("shows the day move, the delivery share and the price day on each row", async () => {
    mount({ items: [priced({})], not_now: [] });
    const quote = await screen.findByTestId("wl-quote");
    expect(quote.textContent).toBe("Today +2.8% · Delivery 54.5% · 27 Nov");
  });
  it("shows only what we hold: no delivery share, no part of the line about it", async () => {
    mount({ items: [priced({ delivery_pct: null })], not_now: [] });
    const quote = await screen.findByTestId("wl-quote");
    expect(quote.textContent).toBe("Today +2.8% · 27 Nov");
  });
  it("shows no quote line for a stock with no price", async () => {
    mount({ items: [priced({ price: null, prev_close: null, price_on: null })], not_now: [] });
    expect((await screen.findAllByText("aaa")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("wl-quote")).toBeNull();
  });
});

describe("the headline sentence", () => {
  it("is left out while no watched stock has a call: no 'best chance 0%'", async () => {
    mount({ items: [item("AAA", "stock")], not_now: [] });
    expect((await screen.findAllByText("aaa")).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("close to a buy");
  });
});
