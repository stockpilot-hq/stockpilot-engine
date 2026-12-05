// Market "Institutional flows" and "Biggest movers" from the payload: values, the as-of and missing-day lines, the empty
// states, in English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import { FlowsSection } from "./Flows";
import { MoversSection } from "./Movers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const payload = (sections: Record<string, unknown>) => ({
  key: "market",
  as_of: "2026-11-27",
  built_at: "2026-11-27T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections },
});
const amounts = (buy: number, sell: number) => ({
  buy,
  sell,
  net: Math.round((buy - sell) * 100) / 100,
});
const FLOWS = {
  as_of: "2026-11-27",
  since: "2026-11-20",
  missing_days: [],
  days: [
    { date: "2026-11-27", fii: amounts(9120.55, 10433.2), dii: amounts(11250.42, 9876.11) },
    { date: "2026-11-20", fii: amounts(23596.4, 13287.98), dii: amounts(18492.63, 23352.43) },
  ],
};
const mover = (symbol: string, change_pct: number, name: string | null = null) => ({
  symbol,
  name,
  close: 100,
  change_pct,
  turnover_cr: 25,
});
const MOVERS = {
  as_of: "2026-11-20",
  floor_cr: 1,
  gainers: [mover("AAA", 4.43, "Aaa Works"), mover("BBB", 2.1)],
  losers: [mover("CCC", -4.27)],
  unnamed: 2,
};

function show(ui: ReactElement, body: unknown, lang: "en" | "bn" = "en") {
  vi.stubGlobal("fetch", vi.fn(screenAnswers({ market: body })));
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>{ui}</WordsProvider>
    </QueryClientProvider>,
  );
}

describe("Institutional flows", () => {
  it("shows the latest day for FII and DII, the first saved day, and the net history", async () => {
    show(<FlowsSection />, payload({ flows: FLOWS }));
    await waitFor(() => expect(screen.getByTestId("flows-today")).toBeTruthy());
    const today = screen.getByTestId("flows-today").textContent ?? "";
    expect(today).toContain("9,121");
    expect(today).toContain("−1,313");
    expect(today).toContain("+1,374");
    expect(screen.getByTestId("flows-asof").textContent).toBe(
      "Latest day: 27 Nov 2026. Saved since 20 Nov 2026.",
    );
    expect(screen.getByTestId("flows-history").textContent).toContain("+10,308");
    expect(screen.queryByTestId("flows-missing")).toBeNull();
  });

  it("names a day we never saved instead of showing zero", async () => {
    show(<FlowsSection />, payload({ flows: { ...FLOWS, missing_days: ["2026-11-23"] } }));
    await waitFor(() =>
      expect(screen.getByTestId("flows-missing").textContent).toContain("23 Nov"),
    );
  });

  it("is absent when no day is saved yet", async () => {
    show(<FlowsSection />, payload({}));
    await waitFor(() => expect(screen.queryByTestId("flows-loading")).toBeNull());
    expect(document.querySelector("[data-pane=flows]")).toBeNull();
  });

  it("speaks Bengali", async () => {
    show(<FlowsSection />, payload({ flows: FLOWS }), "bn");
    await waitFor(() =>
      expect(screen.getByTestId("flows-asof").textContent).toContain("সর্বশেষ দিন"),
    );
  });
});

describe("Biggest movers", () => {
  it("lists gainers and losers with the name, or the symbol when the master list has none", async () => {
    show(<MoversSection />, payload({ movers: MOVERS }));
    await waitFor(() => expect(screen.getByTestId("movers-asof")).toBeTruthy());
    const text = document.body.textContent ?? "";
    expect(text).toContain("Aaa Works");
    expect(text).toContain("+4.43%");
    expect(text).toContain("BBB");
    expect(text).toContain("−4.27%");
    expect(screen.getByTestId("movers-asof").textContent).toContain("1 crore");
    expect(text).not.toMatch(/Later|sample/);
  });

  it("says plainly when no stock fell", async () => {
    show(<MoversSection />, payload({ movers: { ...MOVERS, losers: [] } }));
    await waitFor(() => expect(document.body.textContent).toContain("No stock fell."));
  });

  it("is absent when there are no prices yet", async () => {
    show(<MoversSection />, payload({}));
    await waitFor(() => expect(screen.queryByTestId("movers-loading")).toBeNull());
    expect(document.querySelector("[data-pane=movers]")).toBeNull();
  });
});
