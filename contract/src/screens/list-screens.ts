// The screens that read a stock list, the market line or the marks: Today, Watchlist, Search and Marks.
import { z } from "zod";
import { IsoDate } from "../core/time";
import { MarkChange } from "../marks/marks";
import { SearchRows } from "../search/search";
import { PayloadEnvelope } from "./envelope";
import { EventsSection } from "./events";
import { MarketIndices, MarketNews } from "./market";
import { StockList } from "./stock-list";

/** The Today screen: the stock list, the last filing days (public) and the indices the market line is built from. Today's calls are
 * made in the browser from these and the owner-data call. */
export const TodayScreen = PayloadEnvelope.extend({
  key: z.literal("today"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({
      stocks: StockList.optional(),
      events: EventsSection.optional(),
      indices: MarketIndices.optional(),
      news: MarketNews.optional(),
    }),
  }),
});
export type TodayScreen = z.infer<typeof TodayScreen>;

/** The Watchlist screen: the same stock list; the browser keeps the starred stocks. */
export const WatchlistScreen = PayloadEnvelope.extend({
  key: z.literal("watchlist"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({ stocks: StockList.optional() }),
  }),
});
export type WatchlistScreen = z.infer<typeof WatchlistScreen>;

/** The search screen: every instrument on the master list, one row each (`search.rows`), read once per run by the top-bar search. */
export const SearchScreen = PayloadEnvelope.extend({
  key: z.literal("search"),
  body: z.object({ version: z.literal(1), sections: z.object({ rows: SearchRows.optional() }) }),
});
export type SearchScreen = z.infer<typeof SearchScreen>;

/** The marks screen: what changed per stock since the previous published run, the last runs' marks newest first. It holds no
 * person's data; which marks a person has opened is the owner-data call's `marks_seen`. */
export const MarksScreen = PayloadEnvelope.extend({
  key: z.literal("marks"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({
      changes: z.object({ as_of: IsoDate.nullable(), items: z.array(MarkChange) }),
    }),
  }),
});
export type MarksScreen = z.infer<typeof MarksScreen>;
