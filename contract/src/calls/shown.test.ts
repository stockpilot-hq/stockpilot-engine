// The Shown call: from a call and the portfolio rule, the one word a stock shows everywhere.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { CHIPS, chipKey, type RuleWord, shownCall, strengthOf } from "../index";

type Case = {
  name: string;
  verdict: string | null;
  rule?: RuleWord | null;
  held?: boolean;
  thin?: boolean;
  want: {
    word: string | null;
    wordBn: string | null;
    chip: string | null;
    chipKey: string | null;
    hasView: boolean;
    outcome: string;
  };
};

const BN: Record<string, string> = {
  Sell: "বিক্রি করুন",
  Weak: "দুর্বল",
  Hold: "ধরে রাখুন",
  Watch: "নজরে রাখুন",
  Buy: "কিনুন",
  Trim: "Trim",
};
const call = (word: string, chip: string, chipKey = chip) => ({
  word,
  wordBn: BN[word] ?? null,
  chip,
  chipKey,
  hasView: true,
  outcome: "call",
});

const CASES: Case[] = [
  { name: "Sell", verdict: "Sell", want: call("Sell", "sell") },
  { name: "Weak", verdict: "Weak", want: call("Weak", "weak") },
  { name: "Hold, not held", verdict: "Hold", want: call("Hold", "keep") },
  { name: "Hold, held", verdict: "Hold", held: true, want: call("Hold", "keep", "keep.held") },
  { name: "Watch, held", verdict: "Watch", held: true, want: call("Watch", "watch") },
  { name: "Buy", verdict: "Buy", want: call("Buy", "buy") },
  { name: "Trim as a verdict", verdict: "Trim", want: call("Trim", "trim") },
  { name: "rule Sell over Buy", verdict: "Buy", rule: "Sell", want: call("Sell", "sell") },
  {
    name: "rule Trim over Hold, held",
    verdict: "Hold",
    rule: "Trim",
    held: true,
    want: call("Trim", "trim"),
  },
  { name: "rule Buy over Watch", verdict: "Watch", rule: "Buy", want: call("Buy", "buy") },
  {
    name: "rule acts on a stock with no call",
    verdict: null,
    rule: "Sell",
    want: call("Sell", "sell"),
  },
  {
    name: "no view yet",
    verdict: "No view yet",
    want: {
      word: null,
      wordBn: null,
      chip: null,
      chipKey: null,
      hasView: false,
      outcome: "no_view",
    },
  },
  {
    name: "no call at all",
    verdict: null,
    want: {
      word: null,
      wordBn: null,
      chip: null,
      chipKey: null,
      hasView: false,
      outcome: "no_view",
    },
  },
  {
    name: "too thinly traded to forecast",
    verdict: "No view yet",
    thin: true,
    want: {
      word: null,
      wordBn: null,
      chip: null,
      chipKey: null,
      hasView: false,
      outcome: "too_thin",
    },
  },
  {
    name: "a word we do not know is no view",
    verdict: "Strong buy",
    want: {
      word: null,
      wordBn: null,
      chip: null,
      chipKey: null,
      hasView: false,
      outcome: "no_view",
    },
  },
];

it.each(CASES)("$name", ({ verdict, rule, held, thin, want }) => {
  expect(shownCall({ verdict, rule, held, thin })).toEqual(want);
});

it("one chip list: every chip a call can show", () => {
  expect([...CHIPS]).toEqual(["sell", "trim", "weak", "buy", "keep", "watch"]);
});

it("a Hold chip reads as its held variant only on a stock we hold", () => {
  expect(chipKey("keep", true)).toBe("keep.held");
  expect(chipKey("keep", false)).toBe("keep");
  expect(chipKey("sell", true)).toBe("sell");
});

it("states a chance as one whole percent, and none as null", () => {
  expect(strengthOf(0.624)).toBe(62);
  expect(strengthOf(0.625)).toBe(63);
  expect(strengthOf(null)).toBeNull();
  expect(strengthOf(undefined)).toBeNull();
});

describe("the Shown call owns the call words", () => {
  const ROOT = join(import.meta.dirname, "../../..");
  const SKIP = new Set(["node_modules", "dist", ".claude", ".git", "py", "docs", "fixtures"]);
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (SKIP.has(name)) return [];
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !p.includes("testsupport")
        ? [p]
        : [];
    });
  const OWN = ["contract/src/calls/calls.ts", "contract/src/calls/shown.ts"];
  const offenders = (re: RegExp) =>
    ["contract", "money", "api", "web", "adapters"]
      .flatMap((d) => walk(join(ROOT, d)))
      .filter((f) => !OWN.includes(relative(ROOT, f)) && !f.endsWith("contract/src/index.ts"))
      .filter((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .some((l) => !/^\s*(\/\/|\/?\*)/.test(l) && re.test(l)),
      )
      .map((f) => relative(ROOT, f));
  it('writes "No view yet" and the call words only in the contract\'s calls module', () => {
    expect(offenders(/["']No view yet["']/)).toEqual([]);
    expect(offenders(/["']Weak["']/)).toEqual([]);
  });
  it("keeps no second chip list or verdict-to-chip mapping", () => {
    expect(
      offenders(/\bverdictOf\b|\bverdictKey\b|\bcallChip\b|\bCALL_VERDICTS\b|\bcallWord\b/),
    ).toEqual([]);
    expect(offenders(/["']trim["'], ?["']weak["']/)).toEqual([]);
  });
  it("rounds a chance to a percent only here", () => {
    expect(offenders(/Math\.round\([^()]*chance[^()]* \* 100\)/)).toEqual([]);
  });
});
