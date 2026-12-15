import { NO_VIEW, VERDICTS } from "./calls";

/** The chip groups the screens draw, one per call word. `trim` is the portfolio rule's own word, apart from the call's `weak`. */
export const CHIPS = ["sell", "trim", "weak", "buy", "keep", "watch"] as const;
export type Chip = (typeof CHIPS)[number];

/** A word a portfolio rule says over the call's own (Sell on a broken stop, Trim for size, Buy with money left). */
export type RuleWord = "Sell" | "Trim" | "Buy";

const CHIP_OF: Record<string, Chip> = {
  Sell: "sell",
  Trim: "trim",
  Weak: "weak",
  Buy: "buy",
  Hold: "keep",
  Watch: "watch",
};

const WORD_BN: Record<string, string> = {
  Buy: "কিনুন",
  Watch: "নজরে রাখুন",
  Hold: "ধরে রাখুন",
  Weak: "দুর্বল",
  Sell: "বিক্রি করুন",
};

/** The words key under `stock.verdict.` of a chip: a Hold reads "Hold" on a stock we hold (`keep.held`), else "No action". */
export type ChipKey = Chip | "keep.held";
export const chipKey = (chip: Chip, held: boolean): ChipKey =>
  chip === "keep" && held ? "keep.held" : chip;

/** A call's chance as the whole percent every screen shows (0.62 is 62); null when there is none. */
export function strengthOf(chance: number): number;
export function strengthOf(chance: number | null | undefined): number | null;
export function strengthOf(chance: number | null | undefined): number | null {
  return chance == null ? null : Math.round(chance * 100);
}

export type ShownCall = {
  /** The English word every screen shows; null when there is no view. */
  word: string | null;
  /** The word in Kolkata Bengali where the sentences use one (Trim has none and reads as its English word). */
  wordBn: string | null;
  chip: Chip | null;
  /** The words key under `stock.verdict.`: the chip, or `keep.held` for a Hold on a stock we hold ("Hold", else "No action"). */
  chipKey: ChipKey | null;
  hasView: boolean;
  /** Why there is no view: no forecast yet (`no_view`), or a stock too thinly traded to forecast (`too_thin`). */
  outcome: "call" | "no_view" | "too_thin";
};

/** The one call a stock shows, wherever it appears (head, call section, Today, marks, changes feed, lists): the portfolio rule's word where a
 * rule acts on it, else the call's own word. `held` picks the held variant of a Hold; `thin` marks a stock too thinly traded to forecast. */
export function shownCall(input: {
  verdict: string | null | undefined;
  rule?: RuleWord | null;
  held?: boolean;
  thin?: boolean;
}): ShownCall {
  const own = input.verdict && VERDICTS.includes(input.verdict as never) ? input.verdict : null;
  const word = input.rule ?? (own === NO_VIEW ? null : own);
  const chip = word ? (CHIP_OF[word] ?? null) : null;
  if (!word || !chip)
    return {
      word: null,
      wordBn: null,
      chip: null,
      chipKey: null,
      hasView: false,
      outcome: input.thin ? "too_thin" : "no_view",
    };
  return {
    word,
    wordBn: WORD_BN[word] ?? word,
    chip,
    chipKey: chipKey(chip, input.held ?? false),
    hasView: true,
    outcome: "call",
  };
}
