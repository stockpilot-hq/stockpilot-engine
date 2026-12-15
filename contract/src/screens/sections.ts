// Every screen section's shape, once, keyed by section.
import type { z } from "zod";
import { SearchRows } from "../search/search";
import { EventsSection } from "./events";
import { IdeasRanking } from "./ideas";
import { MarketFlows, MarketIndices, MarketMovers, MarketNews, MarketSector } from "./market";
import { RecordScores } from "./record";
import { StockList } from "./stock-list";
import {
  StockCall,
  StockChart,
  StockFacts,
  StockFilings,
  StockHead,
  StockModelView,
  StockNews,
  StockNumbers,
  StockPromoters,
  StockRank,
  StockResults,
  StockValuation,
} from "./stock-sections";

/** Every payload section's shape, once, keyed `<payload key>.<section>` (ADR 0026, design C1). `pnpm gen` writes each as
 *  `section.<key>.schema.json`; a Job that declares a section with no entry here fails to load, and publish checks every body. */
export const PAYLOAD_SECTIONS = {
  "market.indices": MarketIndices,
  "market.sector": MarketSector,
  "market.flows": MarketFlows,
  "market.movers": MarketMovers,
  "market.news": MarketNews,
  "events.events": EventsSection,
  "ideas.ranking": IdeasRanking,
  "today.stocks": StockList,
  "today.events": EventsSection,
  "today.indices": MarketIndices,
  "today.news": MarketNews,
  "watchlist.stocks": StockList,
  "search.rows": SearchRows,
  "record.scores": RecordScores,
  "stock.head": StockHead,
  "stock.chart": StockChart,
  "stock.call": StockCall,
  "stock.rank": StockRank,
  "stock.news": StockNews,
  "stock.results": StockResults,
  "stock.numbers": StockNumbers,
  "stock.facts": StockFacts,
  "stock.filings": StockFilings,
  "stock.promoters": StockPromoters,
  "stock.valuation": StockValuation,
  "stock.view": StockModelView,
} as const satisfies Record<string, z.ZodType>;
