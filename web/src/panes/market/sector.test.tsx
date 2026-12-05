// Market "Sector mood" from the payload: each sector's day, month and three-month move with a plain word, strongest first,
// the as-of line, and the section absent when the payload has no sector, in English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import { SectorSection } from "./Sector";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const payload = (sections: Record<string, unknown>) => ({
  key: "market",
  as_of: "2026-12-03",
  built_at: "2026-12-03T20:00:00+05:30",
  hash: "e".repeat(64),
  body: { version: 1, sections },
});
const SECTOR = {
  as_of: "2026-12-03",
  sectors: [
    { name: "Nifty IT", d1: 1.5, m1: 8.33, m3: 30, mood: "strong" },
    { name: "Nifty Metal", d1: -0.4, m1: 2.8, m3: 11, mood: "flat" },
    { name: "Nifty Pharma", d1: -2, m1: -5, m3: -5, mood: "weak" },
    { name: "Nifty Auto", d1: 0.1, m1: null, m3: null, mood: null },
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
        <SectorSection />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

describe("Sector mood", () => {
  it("lists the sectors strongest first, each with its moves and a plain word", async () => {
    show(payload({ sector: SECTOR }));
    await waitFor(() => expect(screen.getByTestId("sector-asof")).toBeTruthy());
    const rows = screen.getAllByTestId("sector-row").map((r) => r.textContent ?? "");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatch(/Nifty IT.*Strong.*\+1\.50%.*\+8\.33%.*\+30\.00%/);
    expect(rows[2]).toMatch(/Nifty Pharma.*Weak.*−2\.00%.*−5\.00%.*−5\.00%/);
    expect(rows[3]).toContain("Nifty Auto");
    expect(rows[3]).not.toMatch(/Strong|Weak|Flat/);
    expect(screen.getByTestId("sector-asof").textContent).toContain("3 Dec 2026");
    expect(document.body.textContent).not.toMatch(/Later|sample|under maintenance/);
  });

  it("is absent, not an empty box, when there is no sector index", async () => {
    show(payload({ sector: { as_of: "2026-12-03", sectors: [] } }));
    await waitFor(() => expect(screen.queryByTestId("sector-loading")).toBeNull());
    expect(document.querySelector("[data-pane=sector]")).toBeNull();
  });

  it("is absent when the payload has no sector section", async () => {
    show(payload({}));
    await waitFor(() => expect(screen.queryByTestId("sector-loading")).toBeNull());
    expect(document.querySelector("[data-pane=sector]")).toBeNull();
  });

  it("speaks Bengali", async () => {
    show(payload({ sector: SECTOR }), "bn");
    await waitFor(() => expect(screen.getByTestId("sector-asof").textContent).toContain("সমাপনী"));
    expect(screen.getAllByTestId("sector-row")[0]?.textContent).toContain("শক্তিশালী");
  });
});
