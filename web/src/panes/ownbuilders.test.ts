import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const here = import.meta.dirname;
const tests = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return tests(p);
    return /\.test\.tsx?$/.test(n) && n !== "ownbuilders.test.ts" ? [p] : [];
  });

// A top-level helper that builds a stock, story, filing, mark or candidate by hand: the contract's typed builders do that.
const BUILDER =
  /^const (row|rows|stock|story|tag|mark|marks|event|candidate|\w*Screen|screenOf|market|news)\s*=\s*(?:\(|<)/;

describe("pane tests", () => {
  it("build rows and screens with the contract's typed builders, not their own untyped ones", () => {
    const own: string[] = [];
    for (const file of tests(here)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!BUILDER.test(line)) return;
        const body = lines.slice(i, i + 30).join("\n");
        if (/\b(isin|as_of):/.test(body))
          own.push(`${relative(here, file)}:${i + 1} ${line.slice(0, 60)}`);
      });
    }
    expect(own).toEqual([]);
  });
});
