// A stock with no forecast draws no meter and says "No view yet", never "Weak"; a real chance still draws its meter.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import type { StockView } from "./types";
import { StockRow, StockTable } from "./ui";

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
  spark: [],
  ...over,
});

const draw = (lang: "en" | "bn", ui: React.ReactNode) => {
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  return render(<WordsProvider value={words}>{ui}</WordsProvider>);
};

for (const [lang, none, weak] of [
  ["en", "No view yet", "Weak"],
  ["bn", "এখনও মতামত নেই", "দুর্বল"],
] as const) {
  it(`row with no chance: no meter, "${none}" (${lang})`, () => {
    const { container } = draw(lang, <StockRow st={view({ verdict: null, strength: null })} />);
    expect(container.querySelector(".sk-mt")).toBeNull();
    expect(screen.getByText(none)).toBeTruthy();
    expect(screen.queryByText(weak)).toBeNull();
  });
  it(`table with no chance: "${none}", no verdict chip (${lang})`, () => {
    const { container } = draw(
      lang,
      <StockTable rows={[view({ verdict: null, strength: null })]} onPick={() => {}} />,
    );
    expect(container.querySelector(".chip")).toBeNull();
    expect(screen.getByText(none)).toBeTruthy();
  });
}

it("row with a low chance still draws a Weak meter", () => {
  const { container } = draw("en", <StockRow st={view({ strength: 20 })} />);
  expect(container.querySelector(".sk-mt")).not.toBeNull();
  expect(screen.getByText("Weak")).toBeTruthy();
});
