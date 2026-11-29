// Funds: the feed's Buy / Watch call, the held-fund name from the feed, the forecast band, and the banner with no feed.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { bandOf, idTail, lotsOf, matchFund } from "./funds-core";
import { FundsPane, itemsOf } from "./index";

window.matchMedia ??= ((q: string) =>
  ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }) as never) as never;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (id: string, over: Record<string, unknown> = {}) =>
  ({
    id,
    code: 1,
    name: `Fund ${id}`,
    amc: "House",
    category: "Equity Scheme - Flexi Cap Fund",
    nav: 10,
    nav_date: "2026-11-27",
    ter: 0.5,
    ter_regular: 1.5,
    aum_cr: 1000,
    r1: 10,
    r3: 12,
    r5: 11,
    cat_r1: 9,
    cat_r3: 10,
    cat_r5: 10,
    category_n: 20,
    max_fall: -20,
    roll_min: -5,
    roll_median: 11,
    roll_max: 30,
    roll_loss_share: 0.1,
    call: null,
    call_chance: null,
    call_cases: null,
    call_reasons: "",
    fc_low: 9,
    fc_mid: 11,
    fc_high: 14,
    isins_json: "[]",
    ...over,
  }) as never;

describe("funds core", () => {
  it("names a held fund from the feed by ISIN, and by its own name when it is one", () => {
    const funds = [
      { id: "a", name: "Alpha Flexi Cap Fund", isins: ["INF000A01XYZ"] },
      { id: "b", name: "Beta Fund", isins: [] },
    ];
    expect(matchFund({ symbol: "INF000A01XYZ", isin: null }, funds)?.id).toBe("a");
    expect(matchFund({ symbol: "x", isin: "inf000a01xyz" }, funds)?.id).toBe("a");
    expect(matchFund({ symbol: "beta fund", isin: null }, funds)?.id).toBe("b");
    expect(matchFund({ symbol: "INF999Z99ZZZ", isin: null }, funds)).toBeNull();
    expect(idTail("INF000A01XYZ")).toBe("…A01XYZ");
  });
  it("lists only buys of this fund, newest first", () => {
    const t = (side: string, isin: string, d: string) => ({
      kind: "mf",
      side,
      isin,
      symbol: isin,
      trade_date: d,
      quantity: 2,
      price: 10,
    });
    const lots = lotsOf(
      [
        t("buy", "I1", "2026-01-01"),
        t("sell", "I1", "2026-02-01"),
        t("buy", "I2", "2026-03-01"),
        t("buy", "I1", "2026-04-01"),
      ],
      ["I1"],
      "I1",
    );
    expect(lots.map((l) => l.acquired_on)).toEqual(["2026-04-01", "2026-01-01"]);
    expect(lots[0]?.cost).toBe(20);
  });
  it("draws a band only when low, middle and high are all there and in order", () => {
    expect(bandOf({ fc_low: 9, fc_mid: 10, fc_high: 12 })).toEqual({ low: 9, mid: 10, high: 12 });
    expect(bandOf({ fc_low: null, fc_mid: 10, fc_high: 12 })).toBeNull();
    expect(bandOf({ fc_low: 11, fc_mid: 10, fc_high: 12 })).toBeNull();
  });
});

describe("the list", () => {
  it("groups we own, buy, watch; a funds without a call and not held is left out; a held fund the feed lacks gets a name, not its id", () => {
    const funds = [
      row("own", { isins_json: '["INF000A01XYZ"]', call: "watch" }),
      row("b", { call: "buy" }),
      row("w", { call: "watch" }),
      row("none"),
    ];
    const items = itemsOf(
      funds,
      [
        { kind: "mf", symbol: "INF000A01XYZ", isin: "INF000A01XYZ", quantity: 5, avg_price: 1 },
        { kind: "mf", symbol: "INF111B02QQQ", isin: "INF111B02QQQ", quantity: 1, avg_price: 1 },
      ] as never,
      [],
      (c) => c,
      "Mutual fund",
    );
    expect(items.map((i) => `${i.group}:${i.name}`)).toEqual([
      "own:Fund own",
      "own:Mutual fund …B02QQQ",
      "buy:Fund b",
      "watch:Fund w",
    ]);
    expect(items.find((i) => i.fund === null)?.name).not.toContain("INF111B02QQQ");
  });
});

function show(path: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = String(url);
      const hit = Object.entries(path).find(([k]) => u.startsWith(k));
      return hit
        ? new Response(JSON.stringify(hit[1]), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        : new Response("{}", { status: 404 });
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
        <FundsPane />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

describe("Funds screen", () => {
  it("shows the being-built banner when the feed has no funds", async () => {
    show({ "/api/funds?": { as_of: null, total: 0, categories: [], funds: [] } });
    await waitFor(() => expect(screen.getByTestId("banner-funds")).toBeTruthy());
  });
  it("shows a fund's real call, chance and the shaded forecast", async () => {
    const f = row("b", { call: "buy", call_chance: 0.62, call_cases: 90 });
    show({
      "/api/funds?": { as_of: "2026-11-27", total: 1, categories: [], funds: [f] },
      "/api/funds/b": {
        as_of: "2026-11-27",
        fund: {
          ...(f as object),
          navs: [
            ["2025-11-28", 9],
            ["2026-05-28", 9.5],
            ["2026-11-27", 10],
          ],
        },
      },
    });
    await waitFor(() => expect(screen.getByTestId("fund-call")).toBeTruthy());
    expect(screen.getByTestId("asof").textContent).toMatch(/^Fund data as of .*9:00 pm$/);
    expect(screen.getByTestId("fund-call").textContent).toContain("62%");
    await waitFor(() => expect(screen.getByTestId("fc-band")).toBeTruthy());
  });
});
