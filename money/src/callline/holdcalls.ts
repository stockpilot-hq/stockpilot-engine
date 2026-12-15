// The holding-aware calls on Today, beside the call line: Sell on a broken stop or thesis, Trim above the single-stock
// cap, Buy. One pure function over the day's stocks, so Today and the morning email can say the same thing. Every call
// carries its reasons in both languages ("each row says why it is there"). "Nothing to do today" is a valid answer.
import { NO_VIEW } from "../../../contract/src/calls/calls";
import { NOTHING } from "./callline";

export type StockDay = {
  symbol: string;
  /** The model's word: Buy, Watch, Hold, Weak, Sell or "No view yet". */
  verdict: string;
  /** Chance of beating the Nifty over the horizon, 0..1; null with no view. */
  chance: number | null;
  /** The newest close; null when we hold none. */
  price: number | null;
  /** The call's stop: the low end of its range, where it says to sell at once; null with no view. */
  stopAt: number | null;
  /** What the account holds of it, from the latest Kite sync; null when we do not hold it. */
  held: { quantity: number } | null;
};

export type Why = { en: string; bn: string };
export type HoldCall = {
  symbol: string;
  action: "sell" | "trim" | "buy" | "keep" | "closest";
  chance: number | null;
  why: Why[];
};

export type TodayCalls = {
  /** Sells (worst chance first), then Trims (largest share first), then Buys (best chance first). */
  calls: HoldCall[];
  /** Held stocks with no call to act on, weakest chance first. Never part of the headline. */
  keeps: HoldCall[];
  /** Stocks not held that are not a Buy today, best chance first, at most `CLOSEST_MAX`. Never part of the headline. */
  closest: HoldCall[];
  line: { kind: "act" | "nothing"; en: string; bn: string };
};

/** One stock may carry at most this share of what the account holds in priced stocks. */
export const SINGLE_STOCK_CAP = 0.15;
/** "Closest to a buy" lists at most this many stocks. */
export const CLOSEST_MAX = 5;

const inr = (n: number) => `₹${Number(n.toFixed(2)).toLocaleString("en-IN")}`;
const inHundred = (c: number) => Math.round(c * 100);

const byChance = (a: HoldCall, b: HoldCall) =>
  (a.chance ?? 1) - (b.chance ?? 1) || a.symbol.localeCompare(b.symbol);

export function todayCalls(input: {
  stocks: readonly StockDay[];
  /** Rupees left to invest this month; null when no budget is set (a Buy is then still shown). */
  moneyLeft: number | null;
  /** Symbols the owners set aside with Not now. */
  notNow?: ReadonlySet<string>;
  cap?: number;
}): TodayCalls {
  const cap = input.cap ?? SINGLE_STOCK_CAP;
  const live = input.stocks.filter((s) => !input.notNow?.has(s.symbol));
  const owned = live.filter((s) => s.held && s.price !== null);
  const total = owned.reduce((t, s) => t + (s.held?.quantity ?? 0) * (s.price ?? 0), 0);

  const sells: HoldCall[] = [];
  const trims: (HoldCall & { share: number })[] = [];
  const buys: HoldCall[] = [];
  const keeps: HoldCall[] = [];
  const closest: HoldCall[] = [];
  const canBuy = input.moneyLeft === null || input.moneyLeft > 0;

  for (const s of live) {
    if (s.held) {
      const why: Why[] = [];
      if (s.price !== null && s.stopAt !== null && s.price <= s.stopAt)
        why.push({
          en: `Its price, ${inr(s.price)}, is at or below our stop of ${inr(s.stopAt)}.`,
          bn: `এর দাম ${inr(s.price)}, আমাদের স্টপ ${inr(s.stopAt)}-এর সমান বা নিচে।`,
        });
      if (s.verdict === "Sell" && s.chance !== null)
        why.push({
          en: `Our reason for holding it is gone: only a ${inHundred(s.chance)} in 100 chance of beating the Nifty.`,
          bn: `ধরে রাখার কারণ আর নেই: নিফটিকে হারানোর সম্ভাবনা ১০০-তে মাত্র ${inHundred(s.chance)}।`,
        });
      if (why.length) {
        sells.push({ symbol: s.symbol, action: "sell", chance: s.chance, why });
        continue;
      }
      const share = s.price !== null && total > 0 ? (s.held.quantity * s.price) / total : 0;
      if (share > cap && s.price !== null) {
        // Selling s of value v brings the share to (v - s) / (total - s) = cap.
        const n = Math.ceil(((share - cap) * total) / (1 - cap) / s.price - 1e-9);
        trims.push({
          symbol: s.symbol,
          action: "trim",
          chance: s.chance,
          share,
          why: [
            {
              en: `It is ${Math.round(share * 100)}% of what you hold; one stock should stay under ${Math.round(cap * 100)}%. Sell about ${n} shares to bring it back.`,
              bn: `আপনার মোট শেয়ারের ${Math.round(share * 100)}% এটি; একটি শেয়ার ${Math.round(cap * 100)}%-এর নিচে থাকা উচিত। ফিরতে প্রায় ${n}টি শেয়ার বিক্রি করুন।`,
            },
          ],
        });
        continue;
      }
      if (canBuy && s.verdict === "Buy" && s.chance !== null) {
        buys.push(buyCall(s.symbol, s.chance));
        continue;
      }
      keeps.push(keepCall(s.symbol, s.chance));
      continue;
    }
    if (s.chance === null || !["Buy", "Watch", "Hold"].includes(s.verdict)) continue;
    if (canBuy && s.verdict === "Buy") buys.push(buyCall(s.symbol, s.chance));
    else closest.push(closestCall(s.symbol, s.chance, s.verdict === "Buy"));
  }

  sells.sort(byChance);
  trims.sort((a, b) => b.share - a.share || a.symbol.localeCompare(b.symbol));
  buys.sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0) || a.symbol.localeCompare(b.symbol));
  const calls = [...sells, ...trims.map(({ share: _share, ...c }) => c), ...buys];
  keeps.sort(byChance);
  closest.sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0) || a.symbol.localeCompare(b.symbol));
  return {
    calls,
    keeps,
    closest: closest.slice(0, CLOSEST_MAX),
    line: headline(sells, trims, buys),
  };
}

const buyCall = (symbol: string, chance: number): HoldCall => ({
  symbol,
  action: "buy",
  chance,
  why: [
    {
      en: `A ${inHundred(chance)} in 100 chance of beating the Nifty, above our buy line.`,
      bn: `নিফটিকে হারানোর সম্ভাবনা ১০০-তে ${inHundred(chance)}, আমাদের কেনার রেখার উপরে।`,
    },
  ],
});

const keepCall = (symbol: string, chance: number | null): HoldCall => ({
  symbol,
  action: "keep",
  chance,
  why: [
    chance === null
      ? {
          en: `${NO_VIEW}, and nothing says to sell.`,
          bn: "এখনও কোনো মত নেই, আর বেচার কোনো কারণও নেই।",
        }
      : {
          en: `A ${inHundred(chance)} in 100 chance of beating the Nifty; nothing says to sell.`,
          bn: `নিফটিকে হারানোর সম্ভাবনা ১০০-তে ${inHundred(chance)}; বেচার কোনো কারণ নেই।`,
        },
  ],
});

/** A stock not held that is not a Buy today: either short of the buy line, or rated Buy with no money left. */
const closestCall = (symbol: string, chance: number, ratedBuy: boolean): HoldCall => ({
  symbol,
  action: "closest",
  chance,
  why: [
    ratedBuy
      ? {
          en: `Our model likes it (${inHundred(chance)} in 100), but there is no money left this month.`,
          bn: `আমাদের মডেলের পছন্দ (১০০-তে ${inHundred(chance)}), কিন্তু এই মাসে টাকা বাকি নেই।`,
        }
      : {
          en: `A ${inHundred(chance)} in 100 chance of beating the Nifty, short of our buy line.`,
          bn: `নিফটিকে হারানোর সম্ভাবনা ১০০-তে ${inHundred(chance)}, আমাদের কেনার রেখার নিচে।`,
        },
  ],
});

/** One sentence per group that has a call: its first stock, and how many more. */
function headline(sells: HoldCall[], trims: HoldCall[], buys: HoldCall[]): TodayCalls["line"] {
  const parts: Why[] = [];
  const more = (n: number) =>
    n > 0 ? { en: ` and ${n} more`, bn: ` ও আরও ${n}টি` } : { en: "", bn: "" };
  for (const [group, en, bn] of [
    [sells, "Sell", "বিক্রি করুন"],
    [trims, "Trim", "কিছু বিক্রি করুন"],
    [buys, "Consider buying", "কেনার কথা ভাবুন"],
  ] as const) {
    const first = group[0];
    if (!first) continue;
    const m = more(group.length - 1);
    parts.push({
      en: `${en} ${first.symbol}${m.en}.`,
      bn: `${first.symbol}${m.bn} ${bn}।`,
    });
  }
  if (!parts.length) return { kind: "nothing", en: NOTHING.en, bn: NOTHING.bn };
  return {
    kind: "act",
    en: parts.map((p) => p.en).join(" "),
    bn: parts.map((p) => p.bn).join(" "),
  };
}
