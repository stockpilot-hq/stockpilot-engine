// The stock pane (N2, approved 8 Dec): the head, the chart, the numbers grid, then a two-column block (RULES 20): Our view, Results, News, Promoters, Filings (the owner's own position joins it when switched on). Each section is one file that reads the stock's shard screen
// (ADR 0020) through its own <Pane>, sits behind its own banner switch, and may fail alone. To move a section, move its line.
import { CallSection } from "./CallSection";
import { ChartSection } from "./ChartSection";
import { FilingsSection } from "./FilingsSection";
import { HeadSection } from "./HeadSection";
import { HoldingSection } from "./HoldingSection";
import { NewsSection } from "./NewsSection";
import { NumbersSection } from "./NumbersSection";
import { PromotersSection } from "./PromotersSection";
import { ResultsSection } from "./ResultsSection";

export function StockDetail({ symbol }: { symbol: string }) {
  const sym = symbol.toUpperCase();
  return (
    <article className="sk" data-testid="stock-detail">
      <HeadSection symbol={sym} />
      <ChartSection symbol={sym} />
      <NumbersSection symbol={sym} />
      <div className="sk-low" data-testid="stock-low">
        <CallSection symbol={sym} />
        <HoldingSection symbol={sym} />
        <ResultsSection symbol={sym} />
        <NewsSection symbol={sym} />
        <PromotersSection symbol={sym} />
        <FilingsSection symbol={sym} />
      </div>
    </article>
  );
}
