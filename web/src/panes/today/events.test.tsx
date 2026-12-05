// Today "Events": the filings that touch stocks we hold or watch, each with its kind, its words and a link to the filing;
// the as-of line, the "show more" control, Bengali, and no section at all when there are none.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { EventsSection } from "./Events";

afterEach(cleanup);

const ev = (n: number, over: Record<string, unknown> = {}) => ({
  id: `nse-${n}`,
  isin: "INE000000001",
  source: "nse" as const,
  kind: "orders" as const,
  headline: `Fixture Beta ${n}: Bagging/Receiving of orders/contracts`,
  summary: "Received an order worth 120 crore.",
  url: `https://example.test/filing-${n}.pdf`,
  disclosed_at: "2026-11-20T16:02:55+05:30",
  ...over,
});
const SECTION = {
  as_of: "2026-11-20",
  rows: [ev(1), ev(2, { kind: "dividend", source: "bse", headline: "Fixture Delta: Dividend" })],
};

function show(events: Parameters<typeof EventsSection>[0]["events"], lang: "en" | "bn" = "en") {
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  return render(
    <WordsProvider value={words}>
      <EventsSection events={events} />
    </WordsProvider>,
  );
}

describe("Today Events", () => {
  it("lists each filing with its kind, words, time and a link to the filing", () => {
    show(SECTION);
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
    expect(document.body.textContent).not.toMatch(/Later|sample|under maintenance/);
  });

  it("shows the first rows and keeps the rest behind one control", () => {
    show({ ...SECTION, rows: Array.from({ length: 12 }, (_, i) => ev(i + 1)) });
    expect(screen.getAllByTestId("event-row")).toHaveLength(8);
    fireEvent.click(screen.getByTestId("events-more"));
    expect(screen.getAllByTestId("event-row")).toHaveLength(12);
  });

  it("is not shown when no filing touches a stock we hold or watch", () => {
    const { container } = show({ as_of: null, rows: [] });
    expect(container.textContent).toBe("");
  });

  it("speaks Bengali", () => {
    show(SECTION, "bn");
    expect(screen.getByTestId("events-asof").textContent).toContain("পর্যন্ত");
    expect(screen.getAllByTestId("event-row").at(0)?.textContent).toContain("অর্ডার");
  });
});
