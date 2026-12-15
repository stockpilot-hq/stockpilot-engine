import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { deepKitImports } from "./kitBoundary";

const here = __dirname;
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
const sources = () =>
  walk(here)
    .filter((p) => !p.endsWith("kitBoundary.test.ts"))
    .map((p) => ({ path: relative(here, p), text: readFileSync(p, "utf8") }));

describe("the pane kit is reached through its index only", () => {
  it("refuses a deep import into the kit from outside it (fixture)", () => {
    const fixture = [
      { path: "panes/x/deep.ts", text: `import { isStale } from "../../panekit/freshness";\n` },
      {
        path: "panes/x/deep2.ts",
        text: `import type { Crossing } from "../../panekit/crossing";\n`,
      },
      { path: "main.tsx", text: `import { Pane } from "./panekit/Pane";\n` },
      { path: "panes/x/dyn.ts", text: `const m = await import("../../panekit/keys");\n` },
    ];
    expect(deepKitImports(fixture).map((f) => f.path)).toEqual([
      "panes/x/deep.ts",
      "panes/x/deep2.ts",
      "main.tsx",
      "panes/x/dyn.ts",
    ]);
  });

  it("passes the index and the kit's own files", () => {
    const ok = [
      { path: "panes/x/ok.ts", text: `import { Pane } from "../../panekit";\n` },
      { path: "main.tsx", text: `import { Pane } from "./panekit/index";\n` },
      { path: "panekit/Pane.tsx", text: `import { isStale } from "./freshness";\n` },
    ];
    expect(deepKitImports(ok)).toEqual([]);
  });

  it("holds for every source in the web app", () => {
    expect(deepKitImports(sources())).toEqual([]);
  });
});
