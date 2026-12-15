// Live price is the only reader of the prices overlay (its staleness rule lives in one place): no other web module names it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const root = join(__dirname, "..");
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
const READS = /PRICES_OVERLAY|PricesOverlay|overlay\/prices|QUOTE_FRESH_MINUTES/;

it("no module but livePrice reads the prices overlay", () => {
  const readers = walk(root)
    .filter((p) => !/\.test\.tsx?$/.test(p))
    .filter((p) => READS.test(readFileSync(p, "utf8")))
    .map((p) => relative(root, p));
  expect(readers).toEqual(["panekit/livePrice.ts"]);
});
