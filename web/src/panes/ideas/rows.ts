// Turns the Ideas candidates (public, built by the rank Job) into the rows the Ideas list draws, less what this owner holds. Pure.
import {
  type IdeaCandidate,
  type IdeasRanking,
  ideasFor,
  type OwnerData,
} from "@stockpilot/contract";
import type { StockView } from "../_kit/types";

/** The candidates this owner sees, best first: held stocks out, 20 to 30 shown. `rank` is the place among them, from 1. */
export function ideaRows(r: IdeasRanking, owner: OwnerData): StockView[] {
  return ideasFor(r.top, owner).map(
    (c: IdeaCandidate, i): StockView => ({
      id: c.symbol,
      name: c.name,
      symbol: c.symbol,
      sector: c.sector,
      exchange: "NSE",
      verdict: null,
      strength: null,
      noCall: true,
      rank: i + 1,
      price: c.close,
      prev: c.day === null ? null : c.close / (1 + c.day / 100),
      priceOn: r.as_of,
      spark: [],
    }),
  );
}
