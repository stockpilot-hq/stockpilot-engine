// Today: the headline says what to do (or "Nothing to do today."), the calls sit grouped Sell, Trim and Buy with why each
// is there, the holdings date shows, the market line and the filings sit below, and a row opens its stock in the pane.
import { stockScreenName } from "@stockpilot/contract";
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

const call = (symbol: string, action: string, chance: number | null, why: string) => ({
  symbol,
  name: `${symbol} Mills`,
  action,
  chance,
  held: action !== "buy",
  price: 250.5,
  prev_close: 245,
  price_on: "2026-11-27",
  why: [{ en: why, bn: `${why} (বাংলা)` }],
});
const base = {
  line: { kind: "act", en: "Sell AAA. Trim BBB.", bn: "AAA বিক্রি করুন।" },
  calls: [
    call("AAA", "sell", 0.2, "Its price, ₹79, is at or below our stop of ₹80."),
    call("BBB", "trim", 0.5, "It is 30% of what you hold; one stock should stay under 15%."),
    call("CCC", "buy", 0.62, "A 62 in 100 chance of beating the Nifty, above our buy line."),
  ],
  as_of: "2026-11-27",
  holdings_as_of: "2026-11-26",
  events: {
    as_of: "2026-11-27",
    rows: [
      {
        id: "e1",
        isin: "INAAA",
        source: "nse",
        kind: "orders",
        headline: "AAA Mills: Orders",
        summary: "",
        url: "https://example.test/f.pdf",
        disclosed_at: "2026-11-27T10:00:00+05:30",
      },
    ],
  },
  market: {
    as_of: "2026-11-27",
    en: "Nifty 50 closed at 25,648.50, up 1.33%.",
    bn: "Nifty 50 বন্ধ হয়েছে 25,648.50-এ।",
  },
};

const fetched: string[] = [];
function show(today: unknown, lang: "en" | "bn" = "en") {
  fetched.length = 0;
  localStorage.setItem("sp.lang", lang);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string) => {
      fetched.push(String(u));
      return String(u).includes("/api/flags")
        ? Response.json({ flags: {} })
        : String(u) === "/api/pointer/run"
          ? Response.json({ run: "r1" })
          : String(u).includes("/api/today")
            ? Response.json(today)
            : Response.json({}, { status: 404 });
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

describe("Today", () => {
  it("draws the headline, the holdings date, the calls with their reasons, the market line and the filings", async () => {
    show(base);
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sell AAA. Trim BBB."),
    );
    const page = document.body.textContent ?? "";
    expect(page).toContain("Holdings as of 26 Nov.");
    expect(page).toContain("Its price, ₹79, is at or below our stop of ₹80.");
    expect(page).toContain("It is 30% of what you hold");
    expect(page).toContain("A 62 in 100 chance of beating the Nifty");
    // Groups in order: Sell, Trim, Buy.
    const heads = [...document.querySelectorAll(".lgh b")].map((b) => b.textContent);
    expect(heads).toEqual(["Sell", "Trim", "Buy"]);
    expect(screen.getByTestId("market-line").textContent).toBe(
      "Nifty 50 closed at 25,648.50, up 1.33%.",
    );
    expect(screen.getByTestId("market-asof").textContent).toBe("As of 27 Nov 2026.");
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

  it("says Nothing to do today when no call qualifies, and leaves out the market and filings it has none of", async () => {
    show({
      ...base,
      line: { kind: "nothing", en: "Nothing to do today.", bn: "আজ কিছু করার নেই।" },
      calls: [],
      events: { as_of: null, rows: [] },
      market: null,
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nothing to do today."),
    );
    expect(document.body.textContent).toContain("Nothing needs doing in the stocks you hold");
    expect(screen.queryByTestId("market-line")).toBeNull();
    expect(document.querySelector('[data-pane="events"]')).toBeNull();
  });

  it("says plainly when nothing has been synced from Zerodha yet", async () => {
    show({ ...base, holdings_as_of: null });
    await waitFor(() => expect(document.body.textContent).toContain("No holdings yet"));
  });

  it("speaks Bengali", async () => {
    show(base, "bn");
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AAA বিক্রি করুন।"),
    );
    expect(document.body.textContent).toContain("(বাংলা)");
    expect(screen.getByTestId("market-line").textContent).toContain("বন্ধ হয়েছে");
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
