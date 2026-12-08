// A stock with no forecast says "No view yet" in the Table, with no verdict chip. (A list row draws no meter at all: see stockrow.test.)
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import type { StockView } from "./types";
import { StockTable } from "./ui";

afterEach(cleanup);

const view = (over: Partial<StockView> = {}): StockView => ({
  id: "AAA",
  name: "Alpha Ltd",
  symbol: "AAA",
  sector: "",
  exchange: "NSE",
  verdict: "buy",
  strength: 70,
  price: 100,
  prev: 99,
  priceOn: "2026-12-04",
  ...over,
});

const draw = (lang: "en" | "bn", ui: React.ReactNode) => {
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  return render(<WordsProvider value={words}>{ui}</WordsProvider>);
};

for (const [lang, none] of [
  ["en", "No view yet"],
  ["bn", "এখনও মতামত নেই"],
] as const) {
  it(`table with no chance: "${none}", no verdict chip (${lang})`, () => {
    const { container } = draw(
      lang,
      <StockTable rows={[view({ verdict: null, strength: null })]} onPick={() => {}} />,
    );
    expect(container.querySelector(".chip")).toBeNull();
    expect(screen.getByText(none)).toBeTruthy();
  });
}
