// The stock's page: its sections in the order they appear (the approved v10 order: chart, numbers, view, risks, facts). Each section is one file that reads the stock's shard screen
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
      <ValuationSection symbol={sym} />
      <CallSection symbol={sym} />
      <AnalyseSection symbol={sym} />
      <ChangedSection symbol={sym} />
      <HoldingSection symbol={sym} />
      <RisksSection symbol={sym} />
      <FactsSection symbol={sym} />
      <PromotersSection symbol={sym} />
      <ResultsSection symbol={sym} />
      <FilingsSection symbol={sym} />
      <NewsSection symbol={sym} />
    </article>
  );
}
