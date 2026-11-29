// R4: Holdings renders from the API in every state, and the Sync dot shows only when the Worker says so.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { RS } from "../../format";
import { WordsProvider } from "../../words";
import { SyncDot } from "../sync/SyncDot";
import { asOfDay, callWord, dayMonth, Holdings } from "./Holdings";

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
const today = {
  call_line: { kind: "nothing", en: "", bn: "", symbols: [] },
  money_left_inr: null,
  market: null,
  line_stocks: [],
  groups: {
    sell: [
      {
        symbol: "ALFA",
        name: "Alfa Works",
        chance: 0.2,
        price: 120,
        prev_close: 100,
        price_on: "2026-11-27",
        sector: null,
        spark: [],
      },
    ],
    weak: [],
    fine_keep: [],
    close_to_buy: [],
    unusual: [],
  },
  as_of: null,
  stale_held: [],
};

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

it("callWord finds the group of a symbol", () => {
  expect(callWord(today as never, "ALFA")).toBe("pf.call.sell");
  expect(callWord(today as never, "ZZZ")).toBeNull();
  expect(callWord(undefined, "ALFA")).toBeNull();
});

it("shows what is owned with price, gain, call and the as-of date", async () => {
  stub({
    "/api/portfolio/holdings": () =>
      Response.json({ holdings: [holding("ALFA"), holding("BETA", "mf")] }),
    "/api/stocks/info": () =>
      Response.json({
        stocks: [
          {
            symbol: "ALFA",
            name: "Alfa Works",
            price: 120,
            prev_close: 100,
            price_on: "2026-11-27",
            sector: null,
            spark: [],
          },
        ],
      }),
    "/api/today": () => Response.json(today),
  });
  await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("holdings-table")).toBeTruthy());
  expect(screen.getByTestId("asof").textContent).toMatch(/^Prices as of .*6:00 pm$/);
  expect(screen.getByTestId("holdings-table").textContent).toContain("ALFA");
  await waitFor(() =>
    expect(screen.getByText("Alfa Works").closest("a")?.getAttribute("href")).toBe("/stock?s=ALFA"),
  );
  // (120 - 100) * 10
  await waitFor(() =>
    expect(screen.getByTestId("holdings-table").textContent).toContain(`${RS}200`),
  );
  await waitFor(() => expect(screen.getByTestId("holdings-table").textContent).toContain("Sell"));
  // The heading is the worth of what has a price (120 x 10), with the gain on what was paid: 200 on 1,000 is +20.0%.
  await waitFor(() => expect(screen.getByTestId("pf-total").textContent).toContain("1,200"));
  expect(screen.getByTestId("pf-gain").textContent).toContain("+20.0%");
  expect(screen.getByTestId("holdings-table").textContent).toContain("no price yet"); // the fund
});

it("still lists holdings when quotes and calls fail", async () => {
  stub({ "/api/portfolio/holdings": () => Response.json({ holdings: [holding("ALFA")] }) });
  await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("holdings-table")).toBeTruthy());
  expect(screen.getByTestId("holdings-table").textContent).toContain("no price yet");
});

it("says so when nothing has been synced", async () => {
  stub({ "/api/portfolio/holdings": () => Response.json({ holdings: [] }) });
  await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("holdings-empty")).toBeTruthy());
});

it("offers Try again when it fails", async () => {
  stub({});
  await view(<Holdings />);
  await waitFor(() => expect(screen.getByTestId("holdings-failed")).toBeTruthy());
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
