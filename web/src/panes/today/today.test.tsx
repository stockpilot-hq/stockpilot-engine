// Today: the headline says what to do (or "Nothing to do today."), the calls sit grouped Sell, Trim and Buy with why each
// is there, the holdings date shows, nothing sits under the list and pane, and a row opens its stock in the pane.
import { eventRow, stockListRow, stockScreenName, todayScreen } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit";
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

const DAY = "2026-11-27";
const base = todayScreen({
  stocks: {
    as_of: "2026-11-27",
    stocks: [
      stockListRow("AAA", { verdict: "Hold", chance: 0.45, call_on: DAY, price: 79, stop_at: 80 }),
      stockListRow("BBB", { verdict: "Hold", chance: 0.45, call_on: DAY, price: 100 }),
      stockListRow("CCC", {
        price: 250.5,
        prev_close: 245,
        call_on: DAY,
        verdict: "Buy",
        chance: 0.62,
      }),
      stockListRow("DDD", {
        price: 250.5,
        prev_close: 245,
        call_on: DAY,
        verdict: "Buy",
        chance: 0.7,
      }), // nobody holds or watches it: never on Today
    ],
  },
  events: {
    as_of: "2026-11-27",
    since: "2026-11-25",
    missing_sources: [],
    events: [
      eventRow("AAA", { id: "e1" }),
      eventRow("DDD", { id: "e2", url: "", disclosed_at: "2026-11-27T09:00:00+05:30" }),
    ],
  },
  indices: {
    as_of: "2026-11-27",
    missing_days: [],
    breadth: { advances: 0, declines: 0, unchanged: 0 },
    week52: null,
    indices: [
      {
        name: "Nifty 50",
        close: 25648.5,
        change_pct: 1.33,
        pe: null,
        pb: null,
        div_yield: null,
        trend: [],
      },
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
  never_show: [],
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
  it("draws the shared stock row and puts the title in the page head above the list and pane", async () => {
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
    expect(frame.firstElementChild?.className).toContain("lp-list");
    expect(frame.lastElementChild?.className).toContain("lp-pane");
    // the title is the page head right above the frame, never inside the list
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.closest(".lp")).toBeNull();
    expect(h1.closest(".ph")?.nextElementSibling).toBe(frame);
  });

  it("draws the headline, the holdings date and the calls with their reasons, and nothing under the list and pane", async () => {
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
    // The market line, the stocks in the news and the filings live on Market and News and in the stock pane, not under Today.
    expect(screen.queryByTestId("market-line")).toBeNull();
    expect(screen.queryByTestId("inthenews-row")).toBeNull();
    expect(screen.queryByTestId("event-row")).toBeNull();
    expect(
      document.querySelector(
        '[data-pane="market-health"], [data-pane="in-the-news"], [data-pane="events"]',
      ),
    ).toBeNull();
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

  it("leaves out a filter chip that would show nothing, and keeps All", async () => {
    show(base);
    await waitFor(() => expect(screen.getAllByTestId("stock-row").length).toBeGreaterThan(0));
    const chips = [...document.querySelectorAll(".k-chipbtn")].map((b) => b.textContent ?? "");
    expect(chips[0]).toMatch(/^All\d+$/);
    for (const c of chips) expect(c).not.toMatch(/\D0$/);
  });

  it("raises a stock whose two views disagree in its own group, marked, and leaves the headline alone", async () => {
    const two = { on: "2026-11-27", call: "buy" as const, chance_pct: 66, two_views: true };
    const stocks = [
      ...(base.body.sections.stocks?.stocks ?? []),
      stockListRow("EEE", {
        price: 250.5,
        prev_close: 245,
        call_on: DAY,
        verdict: "Weak",
        chance: 0.3,
        model_view: two,
      }),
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
    show(todayScreen({ ...base.body.sections, stocks: { as_of: "2026-11-27", stocks } }), watching);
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

  describe("groups and folding", () => {
    // AAA breaks its stop (Sell); K1..K7 are held and quiet (Keep); CCC is a Buy; W1..W7 are watched and short of a buy.
    const keepers = ["K1", "K2", "K3", "K4", "K5", "K6", "K7"];
    const waits = ["W1", "W2", "W3", "W4", "W5", "W6", "W7"];
    const list = [
      stockListRow("AAA", { verdict: "Hold", chance: 0.45, call_on: DAY, price: 79, stop_at: 80 }),
      ...keepers.map((s) =>
        stockListRow(s, { verdict: "Hold", chance: 0.45, call_on: DAY, price: 100 }),
      ),
      stockListRow("CCC", {
        price: 250.5,
        prev_close: 245,
        call_on: DAY,
        verdict: "Buy",
        chance: 0.62,
      }),
      ...waits.map((s, i) =>
        stockListRow(s, {
          price: 250.5,
          prev_close: 245,
          call_on: DAY,
          verdict: "Watch",
          chance: 0.58 - i * 0.01,
        }),
      ),
    ];
    const many = todayScreen({ stocks: { as_of: "2026-11-27", stocks: list } });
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

    it("starts every group open on a first visit, with its count, and Closest capped at 5", async () => {
      show(many, owner);
      await waitFor(() => expect(screen.getByText("AAA Mills")).toBeTruthy());
      expect(heads()).toEqual([
        ["Sell", "1", "true"],
        ["Buy", "1", "true"],
        ["Keep", "7", "true"],
        ["Closest to a buy", "5", "true"],
      ]);
      expect(screen.getByText("CCC Mills")).toBeTruthy();
      expect(screen.getByText("K1 Mills")).toBeTruthy();
      // Best chance first; the sixth and seventh are not listed.
      expect(screen.getByText("W1 Mills")).toBeTruthy();
      expect(screen.getByText("W5 Mills")).toBeTruthy();
      expect(screen.queryByText("W6 Mills")).toBeNull();
      expect(document.body.textContent).toContain(
        "58 in 100 chance of beating the Nifty, short of our buy line",
      );
    });

    it("remembers a fold the person makes, and opening it again, on the next visit", async () => {
      show(many, owner);
      await waitFor(() => expect(screen.getByText("AAA Mills")).toBeTruthy());
      fireEvent.click(head(/Closest to a buy/));
      expect(screen.queryByText("W1 Mills")).toBeNull();
      cleanup();
      show(many, owner);
      await waitFor(() => expect(screen.getByText("AAA Mills")).toBeTruthy());
      expect(screen.queryByText("W1 Mills")).toBeNull();
      expect(heads().map((h) => h[2])).toEqual(["true", "true", "true", "false"]);
      fireEvent.click(head(/Closest to a buy/));
      expect(screen.getByText("W1 Mills")).toBeTruthy();
      cleanup();
      show(many, owner);
      await waitFor(() => expect(screen.getByText("W1 Mills")).toBeTruthy());
    });

    it("never says there is something to do for Keep and Closest alone, and a folded group's rows stay hidden", async () => {
      show(
        todayScreen({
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
      // Both groups are open: Keep shows its seven; folding it hides them.
      expect(screen.getByText("K1 Mills")).toBeTruthy();
      expect(screen.getByText("K6 Mills")).toBeTruthy();
      fireEvent.click(head(/Keep/));
      expect(screen.queryByText("K1 Mills")).toBeNull();
    });

    it("a quiet held stock shows its own call word in its row, as its pane does, not its group's word (#541)", async () => {
      show(
        todayScreen({
          stocks: {
            as_of: "2026-11-27",
            stocks: keepers.map((k) =>
              k === "K1"
                ? stockListRow(k, { call_on: DAY, price: 100, verdict: "Weak", chance: 0.3 })
                : stockListRow(k, { verdict: "Hold", chance: 0.45, call_on: DAY, price: 100 }),
            ),
          },
        }),
        owner,
      );
      await waitFor(() => expect(heads().length).toBe(1));
      const chipOf = (name: string) =>
        screen.getByText(name).closest("li, tr, article, div")?.textContent ?? "";
      await waitFor(() => expect(screen.getByText("K1 Mills")).toBeTruthy());
      expect(chipOf("K1 Mills")).toContain("Weak"); // the call's own Weak, not the size rule's Trim
      expect(chipOf("K2 Mills")).toContain("Hold"); // held, so a Hold call reads Hold
    });

    it("speaks Bengali in the group names (the call words stay English)", async () => {
      show(many, owner, "bn");
      await waitFor(() => expect(heads().length).toBe(4));
      expect(heads().map((h) => h[0])).toEqual(["Sell", "Buy", "Keep", "কেনার সবচেয়ে কাছে"]);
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

  it("says Nothing to do today when no call qualifies", async () => {
    show(
      todayScreen({
        stocks: {
          as_of: "2026-11-27",
          stocks: [
            stockListRow("AAA", {
              verdict: "Hold",
              chance: 0.45,
              price: 250.5,
              prev_close: 245,
              call_on: DAY,
            }),
          ],
        },
        events: { as_of: null, since: null, missing_sources: [], events: [] },
      }),
      { ...mine, held: [], watch: [] },
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nothing to do today."),
    );
    expect(document.body.textContent).toContain("Nothing needs doing in the stocks you hold");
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
