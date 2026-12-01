// R4: Holdings renders from the API in every state, and the Sync dot shows only when the Worker says so.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { RS } from "../../format";
import { WordsProvider } from "../../words";
import { SyncDot } from "../sync/SyncDot";
import { asOfDay, dayMonth, Holdings } from "./Holdings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const holding = (symbol: string, kind = "stock", source = "kite") => ({
  account: "primary",
  source,
  snapshot_at: "2026-11-26T18:00:00+05:30",
  kind,
  symbol,
  isin: null,
  quantity: 10,
  avg_price: 100,
});
const quote = (symbol: string, over: Record<string, unknown> = {}) => ({
  symbol,
  name: null,
  sector: null,
  price: null,
  prev_close: null,
  price_on: null,
  ...over,
});
const overview = (over: Record<string, unknown> = {}) => ({
  holdings: [],
  quotes: [],
  calls: [],
  calls_as_of: null,
  outside: [],
  money: null,
  mix: null,
  ...over,
});

async function view(node: React.ReactNode) {
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>{node}</WordsProvider>
    </QueryClientProvider>,
  );
}
const stub = (routes: Record<string, () => Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const hit = Object.entries(routes).find(([k]) => url.startsWith(k));
      return hit ? hit[1]() : Response.json({ error: "none" }, { status: 404 });
    }),
  );

it("words the snapshot day", () => {
  expect(asOfDay("2026-11-26T18:00:00+05:30")).toBe("Thu 26 Nov");
  expect(asOfDay(null)).toBeUndefined();
});

it("words the price's day short, for the line under a name", () => {
  expect(dayMonth("2026-11-27")).toBe("27 Nov");
  expect(dayMonth("not a day")).toBe("not a day");
});

it("shows what is owned with price, gain, call and the as-of date, from the one read", async () => {
  stub({
    "/api/portfolio/overview": () =>
      Response.json(
        overview({
          holdings: [holding("ALFA"), holding("BETA", "mf")],
          quotes: [
            quote("ALFA", {
              name: "Alfa Works",
              price: 120,
              prev_close: 100,
              price_on: "2026-11-27",
            }),
          ],
          calls: [{ symbol: "ALFA", chip: "sell", chance: 0.2 }],
          calls_as_of: "2026-11-27",
        }),
      ),
  });
  await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("holdings-table")).toBeTruthy());
  expect(screen.getByTestId("asof").textContent).toMatch(/^Prices as of .*6:00 pm$/);
  expect(screen.getByTestId("holdings-table").textContent).toContain("ALFA");
  expect(screen.getByText("Alfa Works").closest("a")?.getAttribute("href")).toBe("/stock?s=ALFA");
  // (120 - 100) * 10
  expect(screen.getByTestId("holdings-table").textContent).toContain(`${RS}200`);
  expect(screen.getByTestId("holdings-table").textContent).toContain("Sell");
  expect(screen.getByTestId("holdings-table").textContent).toContain("20%");
  // The heading is the worth of what has a price (120 x 10), with the gain on what was paid: 200 on 1,000 is +20.0%.
  expect(screen.getByTestId("pf-total").textContent).toContain("1,200");
  expect(screen.getByTestId("pf-gain").textContent).toContain("+20.0%");
  expect(screen.getByTestId("holdings-table").textContent).toContain("fund price not shown here");
});

it("shows a holding outside India with its statement's day, value and gain", async () => {
  stub({
    "/api/portfolio/overview": () =>
      Response.json(
        overview({
          outside: [
            {
              as_of: "2026-06-30",
              symbol: "TSTCO",
              quantity: 10,
              cost_basis_inr: 50000,
              value_inr: 70000,
              price_usd: 84,
            },
          ],
        }),
      ),
  });
  await view(<Holdings />);
  const table = await screen.findByTestId("holdings-table");
  expect(table.textContent).toContain("TSTCO");
  expect(table.textContent).toContain("Outside India");
  expect(table.textContent).toContain("statement of 30 Jun");
  expect(table.textContent).toContain(`${RS}20,000`); // 70,000 - 50,000
  expect(screen.getByTestId("pf-total").textContent).toContain("70,000");
});

it("says why a figure is blank: no stored price, no call published, not a stock", async () => {
  stub({
    "/api/portfolio/overview": () =>
      Response.json(overview({ holdings: [holding("ALFA")], quotes: [quote("ALFA")] })),
  });
  await view(<Holdings />);
  const table = await screen.findByTestId("holdings-table");
  expect(table.textContent).toContain("no price yet");
  expect(table.textContent).toContain("calls not published yet");
});

it("says so when nothing has been synced", async () => {
  stub({ "/api/portfolio/overview": () => Response.json(overview()) });
  await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("holdings-empty")).toBeTruthy());
});

it("offers Try again when it fails, and does not pretend the screen is empty", async () => {
  stub({});
  await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("holdings-failed")).toBeTruthy());
  expect(screen.queryByTestId("holdings-empty")).toBeNull();
});

it("shows the month's money for the owner, and says the budget is theirs alone for anyone else", async () => {
  stub({
    "/api/portfolio/overview": () =>
      Response.json(
        overview({
          holdings: [holding("ALFA")],
          money: { month: "2026-11", budget: 50000, default: 50000, months: {}, spent: 12000 },
        }),
      ),
  });
  const a = await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("pf-month").textContent).toContain("38,000"));
  a.unmount();
  stub({
    "/api/portfolio/overview": () => Response.json(overview({ holdings: [holding("ALFA")] })),
  });
  await view(<Holdings />);
  await waitFor(() =>
    expect(screen.getByTestId("pf-month").textContent).toContain("shown to the owners only"),
  );
});

it("the Sync dot follows the Worker's answer", async () => {
  const sync = (dot: boolean) => ({
    "/api/sync": () => Response.json({ synced_at: null, changes: null, steps: [], sync_dot: dot }),
  });
  stub(sync(true));
  const a = await view(<SyncDot />);
  await waitFor(() => expect(screen.getByTestId("sync-dot")).toBeTruthy());
  a.unmount();
  stub(sync(false));
  await view(<SyncDot />);
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByTestId("sync-dot")).toBeNull();
});
