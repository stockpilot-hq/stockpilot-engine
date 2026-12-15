// The one stock row Today, Watchlist, Ideas and Market and News draw (#545): the approved card header (name, symbol, role chip, call chip,
// price, day change, star) with at most one short line under it. The seam is the row's own props; each screen supplies only the line.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import type { StockView } from "./types";
import { StockRow } from "./ui";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const st = (over: Partial<StockView> = {}): StockView => ({
  id: "AAA",
  name: "Alpha Works Limited",
  symbol: "AAA",
  sector: "Power",
  exchange: "NSE",
  verdict: "buy",
  strength: 62,
  price: 110,
  prev: 100,
  priceOn: "2026-12-04",
  ...over,
});

function show(props: Partial<Parameters<typeof StockRow>[0]> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({}, { status: 404 })),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <WordsProvider value={words}>
        <StockRow st={st()} relation="hold" {...props} />
      </WordsProvider>
    </QueryClientProvider>,
  );
}
const parts = () =>
  [...document.querySelectorAll("[data-part]")].map((e) => e.getAttribute("data-part"));

it("says a stock too thinly traded to forecast where the call chip would be", () => {
  show({ st: st({ verdict: null, strength: null, thin: true }) });
  expect(screen.getByText("Too thinly traded to forecast")).toBeTruthy();
  expect(parts()).toContain("call");
});

it("draws the card header in the approved order: name, symbol, role, call, price, day change, star", () => {
  show();
  expect(parts()).toEqual(["name", "symbol", "role", "call", "price", "move", "star"]);
  expect(screen.getByText("Alpha Works Limited")).toBeTruthy();
  expect(screen.getByText("AAA")).toBeTruthy();
  expect(screen.getByText("Holding")).toBeTruthy();
  expect(screen.getByText("Buy")).toBeTruthy();
  expect(screen.getByText("₹110")).toBeTruthy();
  expect(screen.getByText("+10.0%")).toBeTruthy();
});

it("says Hold only on a stock we hold; a stock we do not hold reads No action", () => {
  show({ st: st({ verdict: "keep" }), relation: "hold" });
  expect(screen.getByText("Hold")).toBeTruthy();
  cleanup();
  show({ st: st({ verdict: "keep" }), relation: "watch" });
  expect(screen.getByText("No action")).toBeTruthy();
  expect(screen.queryByText("Hold")).toBeNull();
});

it("says Weak for a weak call and Trim only for the portfolio rule's trim", () => {
  show({ st: st({ verdict: "weak" }) });
  expect(screen.getByText("Weak")).toBeTruthy();
  cleanup();
  show({ st: st({ verdict: "trim" }) });
  expect(screen.getByText("Trim")).toBeTruthy();
});

it("says Watching or Idea for the other two roles", () => {
  show({ relation: "watch" });
  expect(screen.getByText("Watching")).toBeTruthy();
  cleanup();
  show({ relation: "idea" });
  expect(screen.getByText("Idea")).toBeTruthy();
});

it("has no sparkline, no meter, no model pill and no second meta line, whatever the stock carries", () => {
  const { container } = show();
  expect(container.querySelector("svg")).toBeNull();
  expect(container.querySelector(".lmeter, .sk-mt, .lmodel, .lmark, .lr2, .k-why")).toBeNull();
  expect(container.querySelectorAll(".lline")).toHaveLength(0);
});

it("draws the one line a screen gives it, once, as plain text and not a pill", () => {
  const { container } = show({ line: "Orders are rising." });
  const lines = container.querySelectorAll(".lline");
  expect(lines).toHaveLength(1);
  expect(lines[0]?.textContent).toBe("Orders are rising.");
  expect(lines[0]?.querySelector(".chip")).toBeNull();
});

it("shows a stock with no call without a call chip, and a ranked idea with its place", () => {
  show({ st: st({ verdict: null }) });
  expect(parts()).toEqual(["name", "symbol", "role", "price", "move", "star"]);
  cleanup();
  show({ st: st({ verdict: null, noCall: true, rank: 3 }), relation: "idea" });
  expect(screen.getByText("#3")).toBeTruthy();
  expect(parts()).toContain("call");
});

it("lets a long name wrap rather than cutting it", () => {
  const long = "Nimbus Integrated Telecom Infrastructure and Allied Services Limited";
  show({ st: st({ name: long }) });
  const name = screen.getByText(long);
  expect(name.className).not.toMatch(/trunc/);
  expect(name.textContent).toBe(long);
});

it("opens the stock on a click of the header, and marks the chosen row", () => {
  const open = vi.fn();
  show({ onClick: open, active: true });
  const head = document.querySelector<HTMLElement>("button.lrow");
  expect(head?.getAttribute("aria-current")).toBe("true");
  fireEvent.click(head as HTMLElement);
  expect(open).toHaveBeenCalledOnce();
});

it("has a star of its own that is not part of the opening button", () => {
  show();
  const star = screen.getByRole("button", { name: "Watch this stock" });
  expect(star.closest("button.lrow")).toBeNull();
  expect(star.getAttribute("aria-pressed")).toBe("false");
});
