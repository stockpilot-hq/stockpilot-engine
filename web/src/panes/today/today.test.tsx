import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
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

const stock = (symbol: string, name: string | null, chance: number | null) => ({
  symbol,
  name,
  chance,
  price: 250.5,
  prev_close: 245,
  price_on: "2026-11-27",
  sector: null,
  spark: [1, 2, 3],
  held: symbol === "AAA",
});
const base = {
  call_line: { kind: "sell", en: "Sell AAA first.", bn: "আগে AAA বিক্রি করুন।", symbols: ["AAA"] },
  money_left_inr: 12000,
  market: null,
  line_stocks: [stock("AAA", "Aaa Mills", 0.2)],
  groups: {
    sell: [stock("AAA", "Aaa Mills", 0.2)],
    weak: [],
    fine_keep: [stock("BBB", "Bbb Foods", 0.55)],
    close_to_buy: [],
    unusual: [],
  },
  as_of: "2026-11-27",
  stale_held: ["CCC"],
  news: [{ symbol: "AAA", name: "Aaa Mills", verdict: "Sell", direction: "bad" }],
};

const fetched: string[] = [];
function show(today: unknown, flags: Record<string, boolean> = {}) {
  fetched.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => {
      fetched.push(String(u));
      return String(u).includes("/api/flags")
        ? Response.json({ flags })
        : String(u).includes("/api/today")
          ? Response.json(today)
          : Response.json({}, { status: 404 });
    }),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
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

describe("Today", () => {
  it("draws the headline, news tiles, grouped list and the stock pane from the API", async () => {
    show(base);
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sell AAA first."),
    );
    const page = document.body.textContent ?? "";
    expect(page).toContain("Aaa Mills");
    expect(page).toContain("Bbb Foods");
    expect(page).toContain("You hold it");
    // The news tile, with its call chip and which way it pushes.
    expect(screen.getByTestId("today-news").textContent).toMatch(/Aaa Mills.*hurts/);
    // One short count, never the paragraph of symbols; dates read 27 Nov, never 2026-11-27.
    expect(page).toContain("1 have no fresh call yet");
    expect(page).not.toContain("CCC");
    expect(page).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(screen.getByTestId("asof").textContent).toMatch(/^Calls as of .*3:30 pm$/);
    expect(screen.getByTestId("calls-banner").textContent).toContain("Calls are from 27 Nov");
    // The right-hand pane shows the first stock; a row selects another.
    await waitFor(() => expect(screen.getByTestId("stock-detail")).toBeTruthy());
    expect(fetched.some((u) => u.endsWith("/api/payload/stock/AAA/head"))).toBe(true);
    fireEvent.click(screen.getByText("Bbb Foods"));
    await waitFor(() =>
      expect(fetched.some((u) => u.endsWith("/api/payload/stock/BBB/head"))).toBe(true),
    );
  });
  it("marks a changed call with what changed, and says which stock is back from a snooze", async () => {
    const changed = {
      ...stock("BBB", "Bbb Foods", 0.34),
      change: {
        since: "2026-11-20",
        from_verdict: "Hold",
        verdict: "Sell",
        from_chance: 0.44,
        chance: 0.34,
      },
    };
    show({ ...base, groups: { ...base.groups, fine_keep: [changed] } });
    // Today's own watch store is fed by /api/watchlist: BBB's snooze ended this week.
    await waitFor(() => expect(screen.getByTestId("change-mark")).toBeTruthy());
    expect(document.body.textContent).toContain("Hold→Sell · 44→34%");
    const { watch } = await import("../_kit/watch");
    watch.hydrate([], [], () => {}, "x", ["BBB"]);
    await waitFor(() =>
      expect(screen.getByTestId("back-snooze").textContent).toBe("Back from snooze"),
    );
  });
  it("shows the failed state when the API does not answer", async () => {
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
});
