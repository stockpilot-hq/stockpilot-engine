// C-414-1: a Worker route reads public data only from the screen store (ADR 0020, #414). The Parts readers
// (`publish/read`, `publish/parts`) are the D1 adapter's business; a route module that imports them composes public data per
// request. The files below are the ones still allowed to, each with the ticket that removes it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const ROOT = new URL("../api/src/", import.meta.url).pathname;
const PUBLIC_READERS =
  /from\s+["'](\.\.?\/)+(publish\/(read|parts)|calls\/latest|stocks\/info)["']/;

/** Folders and files that may read the Parts. Holdings reads them until it moves to a screen (v4.1). */
const ALLOWED: Record<string, string> = {
  "publish/": "the Parts adapter itself and the publish door",
  "previewseed/": "writes the invented seed, reads nothing for a request",
  "calls/latest.ts":
    "the portfolio overview's call lookup, until Holdings moves to a screen (v4.1)",
  "stocks/info.ts":
    "the portfolio overview's name and price lookup, until Holdings moves to a screen (v4.1)",
  "portfolio/overview.ts": "the Holdings screen, until it moves to a screen (v4.1)",
  "analyse/routes.ts": "one stored Analyse answer for the stock the owner asked about",
  "calendar/routes.ts": "the Jobs' market-open question, signed, not a screen read",
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && name !== "testkit.ts"
      ? [full]
      : [];
  });
}
const allowed = (file: string) =>
  Object.keys(ALLOWED).some((a) => file === a || file.startsWith(a));

it("C-414-1 no Worker route reads public data from D1 outside the screen store", () => {
  const offenders = sources(ROOT)
    .map((f) => relative(ROOT, f))
    .filter((f) => !allowed(f))
    .filter((f) => PUBLIC_READERS.test(readFileSync(join(ROOT, f), "utf8")));
  expect(offenders, `route code reads public data per request: ${offenders.join(", ")}`).toEqual(
    [],
  );
});

it("C-414-1 the check sees a route that imports a Parts reader", () => {
  expect(PUBLIC_READERS.test('import { readStocks } from "../publish/read";')).toBe(true);
  expect(PUBLIC_READERS.test('import { readOwner } from "../screenstore/owner";')).toBe(false);
});
