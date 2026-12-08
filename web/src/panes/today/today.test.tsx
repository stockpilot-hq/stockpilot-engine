// Today: the headline says what to do (or "Nothing to do today."), the calls sit grouped Sell, Trim and Buy with why each
// is there, the holdings date shows, the market line and the filings sit below, and a row opens its stock in the pane.
import { stockScreenName } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import { TodayScreen } from "./index";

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

const row = (symbol: string, over: Record<string, unknown> = {}) => ({
  symbol,
  isin: `INE000${symbol}000`,
  name: `${symbol} Mills`,
  sector: null,
  price: 250.5,
  prev_close: 245,
  price_on: "2026-11-27",
  delivery_pct: null,
  spark: [],
  rank: null,
  verdict: "Hold",
  chance: 0.45,
  stop_at: null,
  call_on: "2026-11-27",
  ...over,
});
const screenOf = (sections: Record<string, unknown>) => ({
  key: "today",
  as_of: "2026-11-27",
  built_at: "2026-11-27T20:00:00+05:30",
  hash: "t".repeat(64),
  body: { version: 1, sections },
});
const base = screenOf({
  stocks: {
    as_of: "2026-11-27",
    stocks: [
      row("AAA", { price: 79, stop_at: 80 }),
      row("BBB", { price: 100 }),
      row("CCC", { verdict: "Buy", chance: 0.62 }),
      row("DDD", { verdict: "Buy", chance: 0.7 }), // nobody holds or watches it: never on Today
    ],
  },
  events: {
    as_of: "2026-11-27",
    since: "2026-11-25",
    missing_sources: [],
    events: [
      {
        id: "e1",
        isin: "INE000AAA000",
        source: "nse",
        kind: "orders",
        headline: "AAA Mills: Orders",
        summary: "",
        url: "https://example.test/f.pdf",
        disclosed_at: "2026-11-27T10:00:00+05:30",
      },
      {
        id: "e2",
        isin: "INE000DDD000",
        source: "nse",
        kind: "orders",
        headline: "DDD Mills: Orders",
        summary: "",
        url: "",
        disclosed_at: "2026-11-27T09:00:00+05:30",
      },
    ],
  },
  indices: {
    as_of: "2026-11-27",
    missing_days: [],
    breadth: { advances: 0, declines: 0, unchanged: 0 },
    indices: [
      { name: "Nifty 50", close: 25648.5, change_pct: 1.33, pe: null, pb: null, div_yield: null },
    ],
  },
});
const mine = {
  watch: [
    {
      id: "CCC",
      kind: "stock",
      name: null,
      isin: "INE000CCC000",
      added_at: "2026-11-01T10:00:00+05:30",
    },
  ],
  held: [
    { symbol: "AAA", isin: "INE000AAA000", quantity: 10 },
    { symbol: "BBB", isin: "INE000BBB000", quantity: 5 },
  ],
  held_as_of: "2026-11-26",
  not_now: [],
  back_from_snooze: [],
  money_left: null,
};

const fetched: string[] = [];
function show(today: unknown, owner: unknown = mine, lang: "en" | "bn" = "en") {
  fetched.length = 0;
  localStorage.setItem("sp.lang", lang);
  const answer = screenAnswers({ today }, owner);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => {
      fetched.push(String(u));
      return answer(u);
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
        <TodayScreen />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

const PARTS = ["name", "symbol", "role", "call", "price", "move", "star"];

describe("Today", () => {
  it("draws the shared stock row and starts the pane level with the title (#545)", async () => {
    show(base);
    await waitFor(() => expect(screen.getAllByTestId("stock-row").length).toBeGreaterThan(0));
    // #545: the one stock row, and the pane level with the title (it starts where the list column starts)
    for (const r of screen.getAllByTestId("stock-row")) {
      expect(
        [...r.querySelectorAll("[data-part]")].map((e) => e.getAttribute("data-part")),
      ).toEqual(PARTS);
      expect(r.querySelectorAll(".lline").length).toBeLessThanOrEqual(1);
    }
    const frame = document.querySelector(".lp") as HTMLElement;
    expect(frame.parentElement?.firstElementChild).toBe(frame);
    expect(frame.firstElementChild?.className).toContain("lp-list");
    expect(frame.lastElementChild?.className).toContain("lp-pane");
    expect(screen.getByRole("heading", { level: 1 }).closest(".lp-list")).toBe(
      frame.firstElementChild,
    );
  });

  it("draws the headline, the holdings date, the calls with their reasons, the market line and the filings", async () => {
    show(base);
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Sell AAA. Trim BBB. Consider buying CCC.",
      ),
    );
    const page = document.body.textContent ?? "";
    expect(page).toContain("Holdings as of 26 Nov.");
    expect(page).toContain("Its price, ₹79, is at or below our stop of ₹80.");
    expect(page).toMatch(/It is \d+% of what you hold; one stock should stay under 15%/);
    expect(page).toContain("A 62 in 100 chance of beating the Nifty");
    // Groups in order: Sell, Trim, Buy.
    const heads = [...document.querySelectorAll(".lgh b")].map((b) => b.textContent);
    expect(heads).toEqual(["Sell", "Trim", "Buy"]);
    // A stock nobody holds or watches is not a call, whatever its verdict.
    expect(page).not.toContain("DDD Mills");
    expect(screen.getByTestId("market-line").textContent).toBe(
      "Nifty 50 closed at 25,648.50, up 1.33%.",
    );
    expect(screen.getByTestId("market-asof").textContent).toBe("As of 27 Nov 2026.");
    // Only the filing that touches a stock we hold or watch.
    expect(screen.getAllByTestId("event-row")).toHaveLength(1);
    expect(page).not.toMatch(/\d{4}-\d{2}-\d{2}|Later|sample|NaN|undefined/);
    expect(screen.getByTestId("calls-banner").textContent).toContain("Calls are from 27 Nov");
    // The right-hand pane shows the first stock; a row selects another.
    await waitFor(() => expect(screen.getByTestId("stock-detail")).toBeTruthy());
    expect(fetched.includes(`/api/screen/r1/${stockScreenName("AAA")}`)).toBe(true);
    fireEvent.click(screen.getByText("CCC Mills"));
    await waitFor(() =>
      expect(fetched.includes(`/api/screen/r1/${stockScreenName("CCC")}`)).toBe(true),
    );
  });

  it("raises a stock whose two views disagree in its own group, marked, and leaves the headline alone", async () => {
    const two = { on: "2026-11-27", call: "buy", chance_pct: 66, two_views: true };
    const stocks = [
      ...(base.body.sections as { stocks: { stocks: unknown[] } }).stocks.stocks,
      row("EEE", { verdict: "Weak", chance: 0.3, model_view: two }),
    ];
    const watching = {
      ...mine,
      watch: [
        ...mine.watch,
        {
          id: "EEE",
          kind: "stock",
          name: null,
          isin: "INE000EEE000",
          added_at: "2026-11-02T10:00:00+05:30",
        },
      ],
    };
    show(screenOf({ ...base.body.sections, stocks: { as_of: "2026-11-27", stocks } }), watching);
    await waitFor(() => expect(screen.getByText("EEE Mills")).toBeTruthy());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Sell AAA. Trim BBB. Consider buying CCC.",
    );
    const heads = [...document.querySelectorAll(".lgh b")].map((b) => b.textContent);
    expect(heads).toEqual(["Sell", "Trim", "Buy", "Two views"]);
    expect(document.body.textContent).toContain(
      "Our model says buy (66 in 100); our numbers say Weak.",
    );
    // the one line under the row says it, in plain words: no pill, no second line
    const lines = [...document.querySelectorAll(".lline")].map((e) => e.textContent ?? "");
    expect(lines.filter((l) => l.startsWith("Two views"))).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="stock-row"] .lline')).toHaveLength(
      document.querySelectorAll(".lline").length,
    );
  });

  describe("in the news", () => {
    const tag = (symbol: string, over: Record<string, unknown> = {}) => ({
      symbol,
      isin: `INE000${symbol}000`,
      name: `${symbol} Mills`,
      sector: "Autos",
      direction: "good",
      size: "small",
      why_en: `${symbol} orders rise.`,
      why_bn: "অর্ডার বাড়ছে।",
      ...over,
    });
    const tale = (id: string, stocks: unknown[], over: Record<string, unknown> = {}) => ({
      id,
      title: `Headline ${id}`,
      link: `https://news.example/${id}`,
      source: "Wire",
      source_count: 1,
      published_at: "2026-11-27T09:00:00+05:30",
      thumbnail: "",
      kind: "wire",
      region: "india",
      weight: 2,
      fade: 0.5,
      slow_fade: 0.9,
      size: null,
      sector: null,
      stocks,
      ...over,
    });
    const withNews = (stories: unknown[]) =>
      screenOf({
        ...(base.body.sections as Record<string, unknown>),
        news: {
          as_of: "2026-11-27",
          ranked_at: "2026-11-27T20:00:00+05:30",
          stories,
          sectors: {},
        },
      });

    it("lists the held and watched stocks with a story, each with its best headline and why", async () => {
      show(
        withNews([
          tale("a", [tag("AAA")]),
          tale("c", [tag("CCC", { direction: "bad", why_en: "CCC margins fall." })], { weight: 3 }),
          tale("d", [tag("DDD")]), // nobody holds or watches it
        ]),
      );
      await waitFor(() => expect(screen.getAllByTestId("inthenews-row")).toHaveLength(2));
      const [first, second] = screen.getAllByTestId("inthenews-row");
      expect(first?.textContent).toContain("CCC Mills");
      expect(first?.textContent).toContain("Headline c");
      expect(first?.textContent).toContain("CCC margins fall.");
      expect(first?.textContent).toContain("Bad for it");
      expect(second?.textContent).toContain("AAA Mills");
      expect(first?.querySelector("a[href='https://news.example/c']")).toBeTruthy();
      expect(document.body.textContent).not.toContain("DDD Mills");
      // The stock pane beside it has its own "In the news" title; this one is Today's eyebrow.
      expect(
        screen
          .getAllByRole("heading", { name: "In the news" })
          .some((h) => h.className === "k-eyebrow"),
      ).toBe(true);
    });

    it("shows at most 12 stocks", async () => {
      const names = Array.from({ length: 14 }, (_, i) => `N${i}`);
      const rows = names.map((n) => row(n));
      const owner = {
        ...mine,
        held: names.map((n) => ({ symbol: n, isin: `INE000${n}000`, quantity: 1 })),
      };
      const screenWith = screenOf({
        stocks: { as_of: "2026-11-27", stocks: rows },
        news: {
          as_of: "2026-11-27",
          ranked_at: "2026-11-27T20:00:00+05:30",
          stories: names.map((n, i) => tale(`t${i}`, [tag(n)], { source_count: i + 1 })),
          sectors: {},
        },
      });
      show(screenWith, owner);
      await waitFor(() => expect(screen.getAllByTestId("inthenews-row")).toHaveLength(12));
    });

    it("is left out when no story names a stock we hold or watch", async () => {
      show(withNews([tale("d", [tag("DDD")])]));
      await waitFor(() => expect(screen.getByTestId("calls-banner")).toBeTruthy());
      expect(screen.queryByTestId("inthenews-row")).toBeNull();
      expect(
        screen
          .queryAllByRole("heading", { name: "In the news" })
          .some((h) => h.className === "k-eyebrow"),
      ).toBe(false);
    });
  });

  describe("groups and folding", () => {
    // AAA breaks its stop (Sell); K1..K7 are held and quiet (Keep); CCC is a Buy; W1..W7 are watched and short of a buy.
    const keepers = ["K1", "K2", "K3", "K4", "K5", "K6", "K7"];
    const waits = ["W1", "W2", "W3", "W4", "W5", "W6", "W7"];
    const list = [
      row("AAA", { price: 79, stop_at: 80 }),
      ...keepers.map((s) => row(s, { price: 100 })),
      row("CCC", { verdict: "Buy", chance: 0.62 }),
      ...waits.map((s, i) => row(s, { verdict: "Watch", chance: 0.58 - i * 0.01 })),
    ];
    const many = screenOf({ stocks: { as_of: "2026-11-27", stocks: list } });
    const owner = {
      ...mine,
      held: [
        { symbol: "AAA", isin: "INE000AAA000", quantity: 1 },
        ...keepers.map((s) => ({ symbol: s, isin: `INE000${s}000`, quantity: 1 })),
      ],
      watch: ["CCC", ...waits].map((s) => ({
        id: s,
        kind: "stock",
        name: null,
        isin: `INE000${s}000`,
        added_at: "2026-11-01T10:00:00+05:30",
      })),
    };
    const heads = () =>
      [...document.querySelectorAll(".lgh")].map((h) => [
        h.querySelector("b")?.textContent,
        h.querySelector(".n")?.textContent,
        h.querySelector("button")?.getAttribute("aria-expanded"),
      ]);
    afterEach(() => localStorage.removeItem("sp.todayfold"));
    /** A group's own header button (the filter chips above the list carry the same words). */
    const head = (name: RegExp) =>
      [...document.querySelectorAll<HTMLButtonElement>(".lgh button")].find((b) =>
        name.test(b.textContent ?? ""),
      ) as HTMLButtonElement;

    it("shows Sell and Buy open, Keep and Closest to a buy folded with their counts, and Closest capped at 5", async () => {
      show(many, owner);
      await waitFor(() => expect(screen.getByText("AAA Mills")).toBeTruthy());
      expect(heads()).toEqual([
        ["Sell", "1", "true"],
        ["Buy", "1", "true"],
        ["Keep", "7", "false"],
        ["Closest to a buy", "5", "false"],
      ]);
      expect(screen.getByText("CCC Mills")).toBeTruthy();
      expect(screen.queryByText("K1 Mills")).toBeNull();
      expect(screen.queryByText("W1 Mills")).toBeNull();
    });

    it("opens a folded group on a tap, and remembers it on the next visit", async () => {
      show(many, owner);
      await waitFor(() => expect(screen.getByText("AAA Mills")).toBeTruthy());
      fireEvent.click(head(/Closest to a buy/));
      // Best chance first; the sixth and seventh are not listed.
      await waitFor(() => expect(screen.getByText("W1 Mills")).toBeTruthy());
      expect(screen.getByText("W5 Mills")).toBeTruthy();
      expect(screen.queryByText("W6 Mills")).toBeNull();
      expect(document.body.textContent).toContain(
        "58 in 100 chance of beating the Nifty, short of our buy line",
      );
      cleanup();
      show(many, owner);
      await waitFor(() => expect(screen.getByText("W1 Mills")).toBeTruthy());
      expect(heads().map((h) => h[2])).toEqual(["true", "true", "false", "true"]);
      // Folding it again is remembered too.
      fireEvent.click(head(/Closest to a buy/));
      expect(screen.queryByText("W1 Mills")).toBeNull();
      cleanup();
      show(many, owner);
      await waitFor(() => expect(screen.getByText("AAA Mills")).toBeTruthy());
      expect(screen.queryByText("W1 Mills")).toBeNull();
    });

    it("never says there is something to do for Keep and Closest alone, and the rows of a folded group stay hidden", async () => {
      show(
        screenOf({
          stocks: {
            as_of: "2026-11-27",
            stocks: list.filter((r) => r.symbol !== "AAA" && r.symbol !== "CCC"),
          },
        }),
        owner,
      );
      await waitFor(() =>
        expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nothing to do today."),
      );
      expect(heads().map((h) => h[0])).toEqual(["Keep", "Closest to a buy"]);
      // Both groups are folded, so no row is on screen; opening Keep shows its seven.
      expect(screen.queryByText("K1 Mills")).toBeNull();
      fireEvent.click(head(/Keep/));
      await waitFor(() => expect(screen.getByText("K1 Mills")).toBeTruthy());
      expect(screen.getByText("K6 Mills")).toBeTruthy();
    });

    it("a quiet held stock shows its own call word in its row, as its pane does, not its group's word (#541)", async () => {
      show(
        screenOf({
          stocks: {
            as_of: "2026-11-27",
            stocks: keepers.map((k) =>
              k === "K1"
                ? row(k, { price: 100, verdict: "Weak", chance: 0.3 })
                : row(k, { price: 100 }),
            ),
          },
        }),
        owner,
      );
      await waitFor(() => expect(heads().length).toBe(1));
      fireEvent.click(head(/Keep/));
      const chipOf = (name: string) =>
        screen.getByText(name).closest("li, tr, article, div")?.textContent ?? "";
      await waitFor(() => expect(screen.getByText("K1 Mills")).toBeTruthy());
      expect(chipOf("K1 Mills")).toContain("Trim");
      expect(chipOf("K2 Mills")).toContain("Hold");
    });

    it("speaks Bengali in the group names (the call words stay English)", async () => {
      show(many, owner, "bn");
      await waitFor(() => expect(heads().length).toBe(4));
      expect(heads().map((h) => h[0])).toEqual(["Sell", "Buy", "Keep", "কেনার সবচেয়ে কাছে"]);
      fireEvent.click(head(/কেনার সবচেয়ে কাছে/));
      await waitFor(() => expect(document.body.textContent).toContain("নজর রাখুন"));
    });
  });

  it("opens with one screen request and the owner call, and never reads the old routes", async () => {
    show(base);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    const count = (prefix: string) => fetched.filter((u) => u.startsWith(prefix)).length;
    // The stock pane beside the list reads its own shard; the tab itself reads its screen once.
    expect([count("/api/my/screen/today"), count("/api/owner-data")]).toEqual([1, 1]);
    expect(count("/api/screen/r1/today")).toBe(0); // the whole day's list is never downloaded
    const old = /^\/api\/(today|watchlist|payload\/(events|market|ideas))/;
    expect(fetched.filter((u) => old.test(u))).toEqual([]);
  });

  it("keeps a holding when the stock was renamed: the owner's ISIN finds it", async () => {
    show(base, {
      ...mine,
      held: [{ symbol: "OLDNAME", isin: "INE000AAA000", quantity: 10 }],
      watch: [],
    });
    await waitFor(() => expect(document.body.textContent).toContain("Its price, ₹79"));
  });

  it("says Nothing to do today when no call qualifies, and leaves out the market and filings it has none of", async () => {
    show(
      screenOf({
        stocks: { as_of: "2026-11-27", stocks: [row("AAA")] },
        events: { as_of: null, since: null, missing_sources: [], events: [] },
      }),
      { ...mine, held: [], watch: [] },
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nothing to do today."),
    );
    expect(document.body.textContent).toContain("Nothing needs doing in the stocks you hold");
    expect(screen.queryByTestId("market-line")).toBeNull();
    expect(document.querySelector('[data-pane="events"]')).toBeNull();
  });

  it("says plainly when nothing has been synced from Zerodha yet", async () => {
    show(base, { ...mine, held_as_of: null, held: [] });
    await waitFor(() => expect(document.body.textContent).toContain("No holdings yet"));
  });

  it("speaks Bengali", async () => {
    show(base, mine, "bn");
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("AAA বিক্রি করুন।"),
    );
    expect(document.body.textContent).toContain("এর দাম");
    expect(screen.getByTestId("market-line").textContent).toContain("বন্ধ হয়েছে");
  });

  it("shows the failed state when the screen does not answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "x" }, { status: 500 })),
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
          <TodayScreen />
        </WordsProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("today-failed")).toBeTruthy(), { timeout: 3000 });
  });

  it("shows the failed state with Try again when the owner call does not answer", async () => {
    const answer = screenAnswers({ today: base });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) =>
        u === "/api/owner-data" ? Response.json({ error: "x" }, { status: 500 }) : answer(u),
      ),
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
          <TodayScreen />
        </WordsProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("owner-failed")).toBeTruthy(), { timeout: 3000 });
  });
});
