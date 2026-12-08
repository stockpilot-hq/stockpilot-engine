// The stock pane (N2, approved 8 Dec): the head, the chart, the numbers grid, then a two-column block: Our view and what hangs off it, Results, News, Promoters, Filings. Each section is one file that reads the stock's shard screen
// (ADR 0020) through its own <Pane>, sits behind its own banner switch, and may fail alone. To move a section, move its line.
import { AnalyseSection } from "./AnalyseSection";
import { CallSection } from "./CallSection";
import { ChangedSection } from "./ChangedSection";
import { ChartSection } from "./ChartSection";
import { FactsSection } from "./FactsSection";
import { FilingsSection } from "./FilingsSection";
import { HeadSection } from "./HeadSection";
import { HoldingSection } from "./HoldingSection";
import { NewsSection } from "./NewsSection";
import { NumbersSection } from "./NumbersSection";
import { PromotersSection } from "./PromotersSection";
import { ResultsSection } from "./ResultsSection";
import { RisksSection } from "./RisksSection";
import { ValuationSection } from "./ValuationSection";

export function StockDetail({ symbol }: { symbol: string }) {
  const sym = symbol.toUpperCase();
  return (
    <article className="sk" data-testid="stock-detail">
      <HeadSection symbol={sym} />
      <ChartSection symbol={sym} />
      <NumbersSection symbol={sym} />
      <div className="sk-low">
        <CallSection symbol={sym} />
        <AnalyseSection symbol={sym} />
        <ChangedSection symbol={sym} />
        <HoldingSection symbol={sym} />
        <RisksSection symbol={sym} />
        <ValuationSection symbol={sym} />
        <ResultsSection symbol={sym} />
        <NewsSection symbol={sym} />
        <PromotersSection symbol={sym} />
        <FilingsSection symbol={sym} />
        <FactsSection symbol={sym} />
      </div>
    </article>
  );
}
