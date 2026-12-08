// The market card's rules as pure functions: which indices sit on the closed card's first line, the calm or nervous word for India VIX,
// best and worst sector of the day, and the stated order of each list in the open card.
import type { IndexLevel, MarketFlows, SectorMood } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import {
  bestWorst,
  CARD_INDICES,
  cardIndices,
  flowsBiggestFirst,
  indicesBiggestFirst,
  sectorsBestFirst,
  trendPoints,
  trendTone,
  vixWord,
} from "./marketview";

const ix = (name: string, change_pct: number | null, close: number | null = 100): IndexLevel => ({
  name,
  close,
  change_pct,
  pe: null,
  pb: null,
  div_yield: null,
  trend: [],
});
const sec = (name: string, d1: number | null): SectorMood => ({
  name,
  d1,
  m1: null,
  m3: null,
  mood: null,
});

describe("closed card indices", () => {
  it("picks Nifty 50, Bank, IT and Smallcap 100 whatever the file's capitals, in that order", () => {
    const all = [
      ix("NIFTY SMALLCAP 100", 1),
      ix("India VIX", 2),
      ix("Nifty IT", 3),
      ix("NIFTY 50", 4),
      ix("NIFTY BANK", 5),
      ix("Nifty Auto", 6),
    ];
    expect(cardIndices(all).map((c) => c.id)).toEqual(CARD_INDICES.map((c) => c.id));
    expect(cardIndices(all).map((c) => c.level.change_pct)).toEqual([4, 5, 3, 1]);
  });
  it("leaves out an index the file does not hold", () => {
    expect(cardIndices([ix("Nifty 50", 1)]).map((c) => c.id)).toEqual(["nifty50"]);
  });
});

describe("India VIX word", () => {
  it("is calm below 16 and nervous from 16", () => {
    expect(vixWord(15.99)).toBe("calm");
    expect(vixWord(16)).toBe("nervous");
  });
});

describe("best and worst sector", () => {
  it("uses the day's move and skips a sector with no day move", () => {
    const r = bestWorst([sec("A", 1.2), sec("B", -2), sec("C", null), sec("D", 0.1)]);
    expect(r?.best.name).toBe("A");
    expect(r?.worst.name).toBe("B");
  });
  it("is null when fewer than one sector has a day move", () => {
    expect(bestWorst([sec("C", null)])).toBeNull();
  });
});

describe("stated orders", () => {
  it("indices: biggest move (either way) first, no-move last", () => {
    expect(
      indicesBiggestFirst([ix("a", 0.5), ix("b", -2), ix("c", null), ix("d", 1)]).map(
        (i) => i.name,
      ),
    ).toEqual(["b", "d", "a", "c"]);
  });
  it("sectors: best day move to worst, no-move last", () => {
    expect(
      sectorsBestFirst([sec("a", -1), sec("b", 2), sec("c", null)]).map((s) => s.name),
    ).toEqual(["b", "a", "c"]);
  });
  it("flows: the larger net flow (either way) first", () => {
    const amt = (net: number) => ({ buy: 0, sell: 0, net });
    const day = {
      date: "2026-12-04",
      fii: amt(-500),
      dii: amt(900),
    } as MarketFlows["days"][number];
    expect(flowsBiggestFirst(day).map((f) => f.id)).toEqual(["dii", "fii"]);
  });
});

describe("the card's 30-day trend line", () => {
  it("draws the closes left to right in a 44 by 22 box, the lowest at the bottom, the highest at the top (2px margin)", () => {
    expect(trendPoints([10, 20, 15])).toBe("0,20 22,2 44,11");
  });
  it("draws a flat month as a line through the middle, and nothing for fewer than two closes", () => {
    expect(trendPoints([5, 5, 5])).toBe("0,11 22,11 44,11");
    expect(trendPoints([5])).toBeNull();
    expect(trendPoints([])).toBeNull();
  });
  it("is green when the month ended at or above where it began, red when below", () => {
    expect(trendTone([10, 12, 10])).toBe("up");
    expect(trendTone([10, 12, 9])).toBe("dn");
  });
});
