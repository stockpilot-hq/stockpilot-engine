// Ideas: the momentum list (rank, one sentence, price and day move), the screener table of every ranked stock, and the banner
// when no ranking exists yet.
import { type IdeasPayload, stockScreenName } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import pane from "./index";
import { ideaRows } from "./rows";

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

const ranking = {
  as_of: "2026-12-03",
  universe: 30,
  ranked: 3,
  sectors: ["Healthcare", "Power"],
  table: {
    symbol: ["AAA", "BBB", "CCC"],
    name: ["Alpha Ltd", "Beta Ltd", "Gamma Ltd"],
    sector: [1, 0, -1],
    close: [110, 50, 200],
    day: [10, -2, null],
    m6: [24, 5, -3],
    m12: [16, 40, -12],
    gap: [0, 8, 30],
    shadow: [1, 3, 2],
  },
  families: [
    {
      name: "momentum",
      grade: "A",
      status: "untested",
      counted: true,
      months: 4,
      ic: null,
      hit: null,
      spread: null,
      t: null,
    },
  ],
  sector_strength: { dates: [], series: [] },
  top: [
    {
      symbol: "AAA",
      why: {
        key: "high",
        en: "Up 16% in the year to a month ago, and at its 1-year high.",
        bn: "ক",
      },
    },
    {
      symbol: "BBB",
      why: {
        key: "up",
        en: "Up 40% in the year to a month ago, and 8% below its 1-year high.",
        bn: "খ",
      },
    },
  ],
};
const payload = (r: unknown): IdeasPayload =>
  ({
    key: "ideas",
    as_of: "2026-12-03",
    built_at: "2026-12-04T07:40:00+05:30",
    hash: "h".repeat(64),
    body: { version: 1, sections: r ? { ranking: r } : {} },
  }) as never;

const noOwner = {
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  money_left: null,
};

function mount(answer: unknown) {
  const fetchMock = vi.fn(screenAnswers({ ideas: answer }, noOwner));
  vi.stubGlobal("fetch", fetchMock);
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
  return fetchMock;
}

it("turns the ranking's columns into rows in rank order, with no call behind them", () => {
  const rows = ideaRows(ranking as never);
  expect(rows.map((r) => [r.symbol, r.rank, r.sector, r.price, r.noCall])).toEqual([
    ["AAA", 1, "Power", 110, true],
    ["BBB", 2, "Healthcare", 50, true],
    ["CCC", 3, "", 200, true],
  ]);
  expect(rows.map((r) => r.m12)).toEqual([16, 40, -12]);
  expect(rows[0]?.prev).toBeCloseTo(100, 6); // 110 after a 10% day
  expect(rows[2]?.prev).toBeNull();
});

it("opens with one screen request and the owner call, and never reads the old payload route", async () => {
  const fetchMock = mount(payload(ranking));
  await screen.findByText("Alpha Ltd");
  const urls = fetchMock.mock.calls.map(([u]) => String(u));
  const count = (prefix: string) => urls.filter((u) => u.startsWith(prefix)).length;
  // The stock pane beside the list reads its own shard; the tab itself reads its screen once.
  expect([count("/api/screen/r1/ideas"), count("/api/owner-data")]).toEqual([1, 1]);
  expect(urls.filter((u) => u.startsWith("/api/payload/ideas"))).toEqual([]);
});

it("lists the best stocks by rank with their sentence, the funnel line and the price day", async () => {
  mount(payload(ranking));
  expect(await screen.findByText(/3 of 30 stocks ranked; the rest trade too thinly/)).toBeTruthy();
  expect((await screen.findByTestId("ideas-asof")).textContent).toBe("Prices as of 3 Dec 2026");
  expect(screen.getByText("Strongest momentum first")).toBeTruthy();
  expect(screen.getAllByTestId("rank-chip").map((c) => c.textContent)).toEqual(["#1", "#2"]);
  expect(
    screen.getByText("Up 16% in the year to a month ago, and at its 1-year high."),
  ).toBeTruthy();
  expect(
    screen.getByText("Up 40% in the year to a month ago, and 8% below its 1-year high."),
  ).toBeTruthy();
  expect(screen.queryByText("Gamma Ltd")).toBeNull(); // only the top of the table is on the list
});

it("shows every ranked stock in the table, sorted by clicking a heading, and opens one in the pane", async () => {
  const fetchMock = mount(payload(ranking));
  fireEvent.click(await screen.findByRole("tab", { name: "Table" }));
  const rows = () =>
    within(screen.getByRole("table"))
      .getAllByRole("row")
      .slice(1)
      .map((r) => r.textContent ?? "");
  expect(rows().map((r) => r.slice(0, 1))).toEqual(["1", "2", "3"]);
  expect(rows()[2]).toContain("Gamma Ltd");
  expect(rows()[2]).toContain("−12.0%");
  fireEvent.click(screen.getByRole("button", { name: /^12 months/ }));
  expect(rows().map((r) => r.slice(0, 1))).toEqual(["2", "1", "3"]); // best 12-month rise first
  fireEvent.click(screen.getByRole("button", { name: /^12 months/ }));
  expect(rows().map((r) => r.slice(0, 1))).toEqual(["3", "1", "2"]);
  fireEvent.click(within(screen.getByRole("table")).getByText("Gamma Ltd"));
  expect(screen.queryByRole("table")).toBeNull(); // back to the list with the pane on that stock
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([u]) => u === `/api/screen/r1/${stockScreenName("CCC")}`),
    ).toBe(true),
  );
});

it("says it is being built when no ranking exists yet", async () => {
  mount(payload(null));
  expect(await screen.findByTestId("banner-ideas")).toBeTruthy();
});
