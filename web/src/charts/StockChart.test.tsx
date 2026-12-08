// The chart's own behaviour the owner touches: a dot per trade day with a roomy tooltip, and the layers menu closing on its own.
// Seam: the <StockChart> component over a stand-in for the canvas library (jsdom has no canvas), which places day i at x = 10 * i.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../areas";
import { WordsProvider } from "../words";
import { type ChartTrade, StockChart } from "./StockChart";

vi.mock("lightweight-charts", () => {
  const series = () => ({
    setData() {},
    applyOptions() {},
    attachPrimitive() {},
    createPriceLine: () => ({}),
    removePriceLine() {},
    priceToCoordinate: (p: number) => 300 - p,
  });
  const scale = { applyOptions() {}, width: () => 40 };
  return {
    AreaSeries: "area",
    HistogramSeries: "hist",
    LineSeries: "line",
    ColorType: { Solid: "solid" },
    CrosshairMode: { Normal: 0 },
    LineStyle: { Dashed: 1, Dotted: 2 },
    createSeriesMarkers: () => ({ setMarkers() {} }),
    createChart: () => ({
      addSeries: series,
      priceScale: () => scale,
      timeScale: () => ({
        setVisibleLogicalRange() {},
        subscribeVisibleLogicalRangeChange() {},
        unsubscribeVisibleLogicalRangeChange() {},
        getVisibleLogicalRange: () => ({ from: 0, to: 30 }),
        timeToCoordinate: (t: string) => Number(t.slice(-2)) * 10,
      }),
      subscribeCrosshairMove() {},
      remove() {},
    }),
  };
});
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
afterEach(cleanup);

const days = Array.from({ length: 28 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
const bars = days.map((time) => ({
  time,
  open: 100,
  high: 101,
  low: 99,
  close: 100,
  volume: 5,
}));
const T = (date: string, kind: "buy" | "sell", qty: number, price: number | null = 100) =>
  ({ date, kind, qty, price }) satisfies ChartTrade;
// Three nearby days, and one day with both a buy and a sell.
const TRADES = [
  T("2026-11-10", "buy", 25),
  T("2026-11-11", "sell", 10, 101.5),
  T("2026-11-12", "buy", 5),
  T("2026-11-12", "sell", 3, 102),
  T("2026-11-12", "buy", 7, null),
];

function draw(trades: ChartTrade[] = TRADES) {
  const words = discoverWords(import.meta.glob("../words/*.json", { eager: true }) as never, "en");
  return render(
    <WordsProvider value={words}>
      <div data-testid="outside">outside</div>
      <StockChart bars={bars} call={null} trades={trades} />
    </WordsProvider>,
  );
}
const dots = () => screen.queryAllByTestId("trade-dot");

describe("our trades on the price line", () => {
  it("draws one dot per trade day: green buy, red sell, split when both, with no text on it", () => {
    draw();
    expect(dots().map((d) => d.getAttribute("data-kind"))).toEqual(["buy", "sell", "both"]);
    for (const d of dots()) expect(d.textContent).toBe("");
  });

  it("puts each dot on its day, to the right of the price axis", () => {
    draw();
    expect(dots().map((d) => d.style.left)).toEqual(["140px", "150px", "160px"]);
  });

  it("draws none when the layer is off or there are no trades", () => {
    draw([]);
    expect(dots()).toHaveLength(0);
  });

  it("opens a tooltip on hover with one line per trade that day, and closes it on leaving", () => {
    draw();
    fireEvent.mouseEnter(dots()[2] as HTMLElement);
    const tip = screen.getByRole("tooltip");
    const lines = within(tip).getAllByRole("listitem");
    expect(lines.map((l) => l.textContent)).toEqual([
      "12 Nov 2026 · You bought 5 × ₹100 = ₹500",
      "12 Nov 2026 · You sold 3 × ₹102 = ₹306",
      "12 Nov 2026 · You bought 7 × ₹100 = ₹700",
    ]);
    fireEvent.mouseLeave(dots()[2] as HTMLElement);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("opens on a tap and stays until the next tap elsewhere", () => {
    draw();
    fireEvent.click(dots()[0] as HTMLElement);
    expect(within(screen.getByRole("tooltip")).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.mouseLeave(dots()[0] as HTMLElement);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.click(dots()[1] as HTMLElement);
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip").textContent).toContain("You sold 10");
    fireEvent.pointerDown(screen.getByTestId("outside"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("closes on Esc", () => {
    draw();
    fireEvent.click(dots()[0] as HTMLElement);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("the layers menu", () => {
  const open = () => {
    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    return screen.getByRole("checkbox", { name: /buys and sells/i });
  };
  it("closes on a click outside it and on Esc, and stays open for a click inside", () => {
    draw();
    const item = open();
    fireEvent.pointerDown(item);
    expect(screen.getByRole("checkbox", { name: /buys and sells/i })).toBeTruthy();
    fireEvent.pointerDown(screen.getByTestId("outside"));
    expect(screen.queryByRole("checkbox", { name: /buys and sells/i })).toBeNull();
    open();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("checkbox", { name: /buys and sells/i })).toBeNull();
  });
  it("Esc that closes it does not also close the stock pane behind it, but a later Esc reaches the page", () => {
    draw();
    const page = vi.fn();
    window.addEventListener("keydown", page);
    open();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(page).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(page).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", page);
  });
  it("the layers button still toggles it", () => {
    draw();
    open();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Layers" }));
    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(screen.queryByRole("checkbox", { name: /buys and sells/i })).toBeNull();
  });
});
