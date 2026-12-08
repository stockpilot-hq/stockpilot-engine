// The market card's rules, pure: what the closed card's first line shows, India VIX in a word, the day's best and worst sector, and
// the order each list of the open card is drawn in (each states it on screen).
import type { FlowAmounts, IndexLevel, MarketFlows, SectorMood } from "@stockpilot/contract";

/** The four indices of the closed card's first line, in order; `match` is the name in the file, compared without case. */
export const CARD_INDICES = [
  { id: "nifty50", match: "nifty 50", short: "Nifty 50" },
  { id: "bank", match: "nifty bank", short: "Nifty Bank" },
  { id: "it", match: "nifty it", short: "Nifty IT" },
  { id: "small", match: "nifty smallcap 100", short: "Smallcap 100" },
] as const;
export type CardIndex = { id: string; short: string; level: IndexLevel };

export function cardIndices(all: readonly IndexLevel[]): CardIndex[] {
  return CARD_INDICES.flatMap((c) => {
    const level = all.find((i) => i.name.toLowerCase() === c.match);
    return level ? [{ id: c.id, short: c.short, level }] : [];
  });
}

export const findVix = (all: readonly IndexLevel[]) =>
  all.find((i) => i.name.toLowerCase() === "india vix" && i.close !== null);

/** India VIX below 16 reads calm; from 16 nervous. */
export const vixWord = (close: number): "calm" | "nervous" => (close < 16 ? "calm" : "nervous");

const size = (v: number | null) => (v === null ? Number.NEGATIVE_INFINITY : Math.abs(v));

/** Indices, the biggest move (up or down) first; an index with no move last. */
export const indicesBiggestFirst = (all: readonly IndexLevel[]): IndexLevel[] =>
  [...all].sort((a, b) => size(b.change_pct) - size(a.change_pct));

/** Sectors, the best day move to the worst; a sector with no day move last. */
export const sectorsBestFirst = (all: readonly SectorMood[]): SectorMood[] =>
  [...all].sort((a, b) => (b.d1 ?? Number.NEGATIVE_INFINITY) - (a.d1 ?? Number.NEGATIVE_INFINITY));

/** The sector with the best and the one with the worst move of the day; null when no sector has a day move. */
export function bestWorst(
  all: readonly SectorMood[],
): { best: SectorMood; worst: SectorMood } | null {
  const moved = sectorsBestFirst(all).filter((s) => s.d1 !== null);
  const best = moved[0];
  const worst = moved[moved.length - 1];
  return best && worst ? { best, worst } : null;
}

/** FII and DII of one day, the larger net flow (bought or sold) first. */
export function flowsBiggestFirst(
  day: MarketFlows["days"][number],
): { id: "fii" | "dii"; amounts: FlowAmounts }[] {
  const rows = [
    { id: "fii" as const, amounts: day.fii },
    { id: "dii" as const, amounts: day.dii },
  ];
  return rows.sort((a, b) => Math.abs(b.amounts.net) - Math.abs(a.amounts.net));
}

const TREND_W = 44;
const TREND_H = 22;
const TREND_PAD = 2;

/** The points of the card's trend line (a 44 by 22 box, 2px margin above and below): the closes left to right, the lowest at the bottom;
 *  a flat month runs through the middle. Null for fewer than two closes (nothing to draw). */
export function trendPoints(closes: readonly number[]): string | null {
  if (closes.length < 2) return null;
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const span = TREND_H - 2 * TREND_PAD;
  return closes
    .map((c, i) => {
      const x = (i / (closes.length - 1)) * TREND_W;
      const y = hi === lo ? TREND_H / 2 : TREND_PAD + (1 - (c - lo) / (hi - lo)) * span;
      return `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;
    })
    .join(" ");
}

/** Green when the month ended at or above where it began. */
export const trendTone = (closes: readonly number[]): "up" | "dn" =>
  (closes[closes.length - 1] ?? 0) >= (closes[0] ?? 0) ? "up" : "dn";
