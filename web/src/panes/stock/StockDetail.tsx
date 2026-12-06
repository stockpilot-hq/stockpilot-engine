// The stock's page: its sections in the order they appear. Each section is one file that reads the stock's shard screen
// (ADR 0020) through its own <Pane>, sits behind its own banner switch, and may fail alone. To move a section, move its line.
import { AnalyseSection } from "./AnalyseSection";
import { CallSection } from "./CallSection";
import { ChangedSection } from "./ChangedSection";
import { ChartSection } from "./ChartSection";
import { HeadSection } from "./HeadSection";
import { HoldingSection } from "./HoldingSection";
import { NewsSection } from "./NewsSection";
import { ResultsSection } from "./ResultsSection";

export function StockDetail({ symbol }: { symbol: string }) {
  const sym = symbol.toUpperCase();
  return (
    <article className="sk" data-testid="stock-detail">
      <HeadSection symbol={sym} />
      <ChartSection symbol={sym} />
      <CallSection symbol={sym} />
      <AnalyseSection symbol={sym} />
      <ChangedSection symbol={sym} />
      <HoldingSection symbol={sym} />
      <ResultsSection symbol={sym} />
      <NewsSection symbol={sym} />
    </article>
  );
}
