// Market "Indices and breadth" from the payload: the Nifty with its valuation, the day's breadth, the as-of line and the
// missing-day line, in English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import { IndicesSection } from "./Indices";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const level = (name: string, close: number, over: Record<string, unknown> = {}) => ({
  name,
  close,
  change_pct: 0.5,
  pe: null,
  pb: null,
  div_yield: null,
  ...over,
});
const payload = (section: Record<string, unknown> | undefined) => ({
  key: "market",
  as_of: "2026-11-20",
  built_at: "2026-11-20T20:00:00+05:30",
  hash: "c".repeat(64),
  body: { version: 1, sections: section ? { indices: section } : {} },
});
const SECTION = {
  as_of: "2026-11-20",
  missing_days: [],
  breadth: { advances: 90, declines: 50, unchanged: 10 },
  indices: [
    level("Nifty 50", 25800.6, { change_pct: 1.12, pe: 21.02, pb: 3.17, div_yield: 1.32 }),
    level("Nifty Bank", 64635.2, { change_pct: -0.4 }),
  ],
};

function show(body: unknown, lang: "en" | "bn" = "en") {
  vi.stubGlobal("fetch", vi.fn(screenAnswers({ market: body })));
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <IndicesSection />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

describe("Indices and breadth", () => {
  it("shows the Nifty 50 with P/E, P/B and dividend yield, and the day's breadth", async () => {
    show(payload(SECTION));
    await waitFor(() =>
      expect(screen.getByTestId("indices-nifty-close").textContent).toBe("25,800.60"),
    );
    const v = screen.getByTestId("indices-valuation").textContent ?? "";
    expect(v).toContain("21.02");
    expect(v).toContain("3.17");
    expect(v).toContain("1.32%");
    expect(screen.getByTestId("indices-breadth").textContent).toContain("90");
    expect(screen.getByTestId("indices-asof").textContent).toBe("Closing figures of 20 Nov 2026.");
    expect(screen.queryByTestId("indices-missing")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Later|sample|under maintenance/);
  });

  it("names a day that has prices but no index close", async () => {
    show(payload({ ...SECTION, missing_days: ["2026-11-21"] }));
    await waitFor(() =>
      expect(screen.getByTestId("indices-missing").textContent).toContain("21 Nov"),
    );
  });

  it("is absent when the payload has no indices yet", async () => {
    show(payload(undefined));
    await waitFor(() => expect(screen.queryByTestId("indices-loading")).toBeNull());
    expect(document.querySelector("[data-pane=indices]")).toBeNull();
  });

  it("speaks Bengali", async () => {
    show(payload(SECTION), "bn");
    await waitFor(() => expect(screen.getByTestId("indices-asof").textContent).toContain("সমাপনী"));
  });
});
