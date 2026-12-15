// The panes that moved to `t(key, values)` pass numbers, days and times to it: none formats a number or fills a template itself.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATED = ["stock", "market", "portfolio", "today", "watchlist", "ideas", "admin"];
const RAW: [what: string, pattern: RegExp][] = [
  ["a raw number format", /\btoFixed\(|\btoLocaleString\(|\bIntl\./],
  ["a template filled by hand", /\.replace\(\s*["'`]\{|\bfill\(/],
  ["the old words hook", /\buseWords\b/],
  [
    "an old format helper",
    /\b(?:money|pct|lakh|shortDay|clock|stamp)\b[^;\n]*from "\.\.\/\.\.\/format"/,
  ],
];

const sources = (dir: string) =>
  readdirSync(join(__dirname, dir))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => ({ file: `${dir}/${f}`, text: readFileSync(join(__dirname, dir, f), "utf8") }));

describe("migrated panes", () => {
  for (const [what, pattern] of RAW) {
    it(`have no ${what}`, () => {
      const hits = MIGRATED.flatMap(sources)
        .filter((s) => pattern.test(s.text))
        .map((s) => s.file);
      expect(hits).toEqual([]);
    });
  }
});
