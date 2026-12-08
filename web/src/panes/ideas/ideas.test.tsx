// Ideas: the momentum list (rank, one sentence, price and day move) of the candidates the screen ships, less the owner's held stocks (20 to 30
// shown), and the banner when no ranking exists yet.
import type { IdeasPayload } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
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

const row = (n: number, over: object = {}) => ({
  symbol: `S${n}`,
  isin: `INE${String(n).padStart(6, "0")}01`,
  name: `Stock ${n}`,
  sector: n === 1 ? "Power" : "",
  close: 100 + n,
  day: n === 1 ? 10 : null,
  m6: 5,
  m12: 10,
  gap: 3,
  shadow: n,
  why: { key: "up", en: `Stock ${n} is up.`, bn: "ক" },
  ...over,
});
const ranking = {
  as_of: "2026-12-03",
  universe: 30,
  ranked: 3,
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
    row(1, {
      name: "Alpha Ltd",
      why: {
        key: "high",
        en: "Up 16% in the year to a month ago, and at its 1-year high.",
        bn: "ক",
      },
    }),
    row(2, {
      name: "Beta Ltd",
      why: {
        key: "up",
        en: "Up 40% in the year to a month ago, and 8% below its 1-year high.",
        bn: "খ",
      },
    }),
  ],
};
const forty = { ...ranking, ranked: 400, top: Array.from({ length: 40 }, (_, i) => row(i + 1)) };
const payload = (r: unknown): IdeasPayload =>
  ({
    key: "ideas",
    as_of: "2026-12-03",
    built_at: "2026-12-04T07:40:00+05:30",
    hash: "h".repeat(64),
    body: { version: 1, sections: r ? { ranking: r } : {} },
  }) as never;

const owner = (held: object[] = []) => ({
  watch: [],
  held,
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  money_left: null,
});
const noOwner = owner();

function mount(answer: unknown, owned = noOwner) {
  const fetchMock = vi.fn(screenAnswers({ ideas: answer }, owned));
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

it("turns the candidates into rows in rank order, with no call behind them", () => {
  const rows = ideaRows(ranking as never, noOwner as never);
  expect(rows.map((r) => [r.symbol, r.rank, r.sector, r.price, r.noCall])).toEqual([
    ["S1", 1, "Power", 101, true],
    ["S2", 2, "", 102, true],
  ]);
  expect(rows[0]?.prev).toBeCloseTo(101 / 1.1, 6); // 101 after a 10% day
  expect(rows[1]?.prev).toBeNull();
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

const PARTS = ["name", "symbol", "role", "call", "price", "move", "star"];

it("draws the shared stock row and puts the title in the page head above the list and pane", async () => {
  mount(payload(ranking));
  await screen.findAllByTestId("stock-row");
  // #545: the one stock row, and the pane level with the title (it starts where the list column starts)
  for (const r of screen.getAllByTestId("stock-row")) {
    expect([...r.querySelectorAll("[data-part]")].map((e) => e.getAttribute("data-part"))).toEqual(
      PARTS,
    );
    expect(r.querySelectorAll(".lline").length).toBeLessThanOrEqual(1);
  }
  const frame = document.querySelector(".lp") as HTMLElement;
  expect(frame.firstElementChild?.className).toContain("lp-list");
  expect(frame.lastElementChild?.className).toContain("lp-pane");
  // the title is the page head right above the frame, never inside the list
  const h1 = screen.getByRole("heading", { level: 1 });
  expect(h1.closest(".lp")).toBeNull();
  expect(h1.closest(".ph")?.nextElementSibling).toBe(frame);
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
});

it("has no table of every ranked stock: the screen ships only the candidates", async () => {
  mount(payload(ranking));
  await screen.findByText("Alpha Ltd");
  expect(screen.queryByRole("tab", { name: "Table" })).toBeNull();
});

it("shows 30 of the 40 candidates, none held, with the held ones taken out and the rest moved up", async () => {
  const held = [3, 7, 12].map((n) => ({
    symbol: `S${n}`,
    isin: `INE${String(n).padStart(6, "0")}01`,
    quantity: 5,
  }));
  mount(payload(forty), owner(held));
  await screen.findByText("Stock 1");
  const chips = screen.getAllByTestId("rank-chip");
  expect(chips).toHaveLength(30);
  for (const n of [3, 7, 12]) expect(screen.queryByText(`Stock ${n}`)).toBeNull();
  expect(screen.getByText("Stock 33")).toBeTruthy(); // 30 shown from 40 less 3 held: the candidates run to 33
  expect(screen.queryByText("Stock 34")).toBeNull();
});

it("says it is being built when no ranking exists yet", async () => {
  mount(payload(null));
  expect(await screen.findByTestId("banner-ideas")).toBeTruthy();
});
