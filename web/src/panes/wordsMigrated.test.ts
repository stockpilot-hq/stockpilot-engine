// Every pane passes numbers, days and times to `t(key, values)`: none formats a number or fills a template itself.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const RAW: [what: string, pattern: RegExp][] = [
  ["a raw number format", /\btoFixed\(|\btoLocaleString\(|\bIntl\./],
  ["a template filled by hand", /\.replace\(\s*["'`]\{|\bfill\(/],
  ["a month name table", /["']Jan["']|["']জানু["']/],
  ["the old words hook", /\buseWords\b/],
  [
    "an old format helper",
    /import\s*\{[^}]*\b(?:money|pct|lakh|shortDay|clock|stamp|RS)\b[^}]*\}\s*from\s*"[./]*format"/,
  ],
];

const panes = __dirname;
const sources = (dir: string): { file: string; text: string }[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)
      ? [{ file: relative(panes, path), text: readFileSync(path, "utf8") }]
      : [];
  });

describe("every pane", () => {
  for (const [what, pattern] of RAW) {
    it(`has no ${what}`, () => {
      const hits = sources(panes)
        .filter((s) => pattern.test(s.text))
        .map((s) => s.file);
      expect(hits).toEqual([]);
    });
  }
});
