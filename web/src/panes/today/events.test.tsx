// Today "Events" from the events payload: what companies filed in the last three days, each with its kind, its words and a
// link to the filing; the as-of line, the missing-source line and the empty state, in English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ID from "../../../../py/tests/fixtures/public_ids.json";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { EventsSection } from "./Events";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ev = (n: number, over: Record<string, unknown> = {}) => ({
  id: `nse-${n}`,
  isin: ID.FIXBETA,
  source: "nse",
  kind: "orders",
  headline: `Fixture Beta ${n}: Bagging/Receiving of orders/contracts`,
  summary: "Received an order worth 120 crore.",
  url: `https://example.test/filing-${n}.pdf`,
  disclosed_at: "2026-11-20T16:02:55+05:30",
  ...over,
});
const payload = (section: Record<string, unknown> | undefined) => ({
  key: "events",
  as_of: "2026-11-20",
  built_at: "2026-11-20T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections: section ? { events: section } : {} },
});
const SECTION = {
  as_of: "2026-11-20",
  since: "2026-11-18",
  missing_sources: [],
  events: [ev(1), ev(2, { kind: "dividend", source: "bse", headline: "Fixture Delta: Dividend" })],
};

function show(body: unknown, lang: "en" | "bn" = "en") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(body, { headers: { etag: '"d"' } })),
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
        <EventsSection />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

describe("Today Events", () => {
  it("lists each filing with its kind, words, time and a link to the filing", async () => {
    show(payload(SECTION));
    await waitFor(() => expect(screen.getAllByTestId("event-row")).toHaveLength(2));
    const [first, second] = screen.getAllByTestId("event-row") as [HTMLElement, HTMLElement];
    expect(first.textContent).toContain("Fixture Beta 1: Bagging/Receiving of orders/contracts");
    expect(first.textContent).toContain("Orders");
    expect(first.textContent).toContain("Received an order worth 120 crore.");
    expect(first.textContent).toContain("20 Nov, 4:02 pm");
    const link = first.querySelector("a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://example.test/filing-1.pdf");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(second.textContent).toContain("Dividend");
    expect(screen.getByTestId("events-asof").textContent).toBe("Filings up to 20 Nov 2026.");
    expect(screen.queryByTestId("events-missing")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Later|sample|under maintenance/);
  });

  it("shows the first rows and keeps the rest behind one control", async () => {
    show(payload({ ...SECTION, events: Array.from({ length: 12 }, (_, i) => ev(i + 1)) }));
    await waitFor(() => expect(screen.getAllByTestId("event-row")).toHaveLength(8));
    fireEvent.click(screen.getByTestId("events-more"));
    expect(screen.getAllByTestId("event-row")).toHaveLength(12);
  });

  it("names a source that gave nothing in the window", async () => {
    show(payload({ ...SECTION, missing_sources: ["bse"] }));
    await waitFor(() => expect(screen.getByTestId("events-missing").textContent).toContain("BSE"));
  });

  it("says plainly when there are no filings yet, and what is missing", async () => {
    show(payload({ as_of: null, since: null, missing_sources: ["nse", "bse"], events: [] }));
    await waitFor(() => expect(screen.getByTestId("events-empty").textContent).toContain("yet"));
    expect(screen.getByTestId("events-missing").textContent).toContain("NSE and BSE");
  });

  it("says plainly when the payload has no events section", async () => {
    show(payload(undefined));
    await waitFor(() => expect(screen.getByTestId("events-empty")).toBeTruthy());
  });

  it("speaks Bengali", async () => {
    show(payload(SECTION), "bn");
    await waitFor(() => expect(screen.getByTestId("events-asof").textContent).toContain("পর্যন্ত"));
    expect(screen.getAllByTestId("event-row").at(0)?.textContent).toContain("অর্ডার");
  });
});
