// Ideas: the momentum list (rank, one sentence, price and day move) of the candidates the screen ships, less the owner's held stocks (the first 25
// shown, a watchlist stock marked), and the banner when no ranking exists yet.
import { type IdeasRanking, ideaCandidate, ideasScreen } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit";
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

const ranking: IdeasRanking = {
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
    ideaCandidate(1, {
      name: "Alpha Ltd",
      sector: "Power",
      prev_close: 90,
      why: {
        key: "high",
        en: "Up 16% in the year to a month ago, and at its 1-year high.",
        bn: "ক",
      },
    }),
    ideaCandidate(2, {
      name: "Beta Ltd",
      why: {
        key: "up",
        en: "Up 40% in the year to a month ago, and 8% below its 1-year high.",
        bn: "খ",
      },
    }),
  ],
};
const forty = {
  ...ranking,
  ranked: 400,
  top: Array.from({ length: 40 }, (_, i) => ideaCandidate(i + 1)),
};
const owner = (held: object[] = [], watch: object[] = []) => ({
  watch,
  held,
  held_as_of: null,
  not_now: [],
  never_show: [],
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

it("opens with one screen request and the owner call, and never reads the old payload route", async () => {
  const fetchMock = mount(ideasScreen(ranking));
  await screen.findByText("Alpha Ltd");
  const urls = fetchMock.mock.calls.map(([u]) => String(u));
  const count = (prefix: string) => urls.filter((u) => u.startsWith(prefix)).length;
  // The stock pane beside the list reads its own shard; the tab itself reads its screen once.
  expect([count("/api/screen/r1/ideas"), count("/api/owner-data")]).toEqual([1, 1]);
  expect(urls.filter((u) => u.startsWith("/api/payload/ideas"))).toEqual([]);
});

const PARTS = ["name", "symbol", "role", "call", "price", "move", "star"];

it("draws the shared stock row and puts the title in the page head above the list and pane", async () => {
  mount(ideasScreen(ranking));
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
  mount(ideasScreen(ranking));
  expect(await screen.findByText(/3 of 30 stocks ranked; the rest trade too thinly/)).toBeTruthy();
  expect((await screen.findByTestId("ideas-asof")).textContent).toBe("Prices as of 3 Dec 2026");
  expect(screen.getByText("Best first")).toBeTruthy();
  expect(screen.getAllByTestId("rank-chip").map((c) => c.textContent)).toEqual(["#1", "#2"]);
  expect(
    screen.getByText("Up 16% in the year to a month ago, and at its 1-year high."),
  ).toBeTruthy();
  expect(
    screen.getByText("Up 40% in the year to a month ago, and 8% below its 1-year high."),
  ).toBeTruthy();
});

it("has no table of every ranked stock: the screen ships only the candidates", async () => {
  mount(ideasScreen(ranking));
  await screen.findByText("Alpha Ltd");
  expect(screen.queryByRole("tab", { name: "Table" })).toBeNull();
});

it("shows 25 of the 40 candidates, none held, with the held ones taken out and the rest moved up", async () => {
  const held = [3, 7, 12].map((n) => ({
    symbol: `S${n}`,
    isin: `INE${String(n).padStart(6, "0")}01`,
    quantity: 5,
  }));
  mount(ideasScreen(forty), owner(held));
  await screen.findByText("Stock 1");
  const chips = screen.getAllByTestId("rank-chip");
  expect(chips).toHaveLength(25);
  for (const n of [3, 7, 12]) expect(screen.queryByText(`Stock ${n}`)).toBeNull();
  expect(screen.getByText("Stock 28")).toBeTruthy(); // 25 shown from 40 less 3 held: the candidates run to 28
  expect(screen.queryByText("Stock 29")).toBeNull();
});

it("keeps a watchlist stock in the list and marks it", async () => {
  const watch = [
    {
      kind: "stock",
      id: "S2",
      name: null,
      isin: "INE00000201",
      added_at: "2026-12-01T10:00:00+05:30",
    },
  ];
  mount(ideasScreen(ranking), owner([], watch));
  await screen.findByText("Alpha Ltd");
  const rows = screen.getAllByTestId("stock-row");
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).not.toContain("On your watchlist");
  expect(rows[1]?.textContent).toContain("On your watchlist");
  expect(rows[1]?.textContent).toContain("Up 40% in the year");
});

it("says it is being built when no ranking exists yet", async () => {
  mount(ideasScreen(null));
  expect(await screen.findByTestId("banner-ideas")).toBeTruthy();
});
