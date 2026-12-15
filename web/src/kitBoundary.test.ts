import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { deepKitImports, kitImportsPane } from "./kitBoundary";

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

describe("the kit does not import the panes (no cycle)", () => {
  it("names a kit file that imports a pane (fixture)", () => {
    const fixture = [
      { path: "panes/_kit/A.tsx", text: `import { Detail } from "../stock";\n` },
      { path: "panes/_kit/B.tsx", text: `import { x } from "../today/deep/file";\n` },
      { path: "panekit/C.ts", text: `const m = await import("../panes/ideas");\n` },
    ];
    expect(kitImportsPane(fixture)).toEqual([
      { path: "panes/_kit/A.tsx", imports: "panes/stock" },
      { path: "panes/_kit/B.tsx", imports: "panes/today/deep/file" },
      { path: "panekit/C.ts", imports: "panes/ideas" },
    ]);
  });

  it("passes the kit's own imports, other folders and any file outside the kit", () => {
    const ok = [
      {
        path: "panes/_kit/A.tsx",
        text: `import { x } from "./ui";\nimport { y } from "../../panekit";\n`,
      },
      { path: "panes/_kit/B.tsx", text: `import { z } from "../../shell/ListFrame";\n` },
      {
        path: "panes/today/i.tsx",
        text: `import { ListPage } from "../_kit/ListPage";\nimport { s } from "../stock";\n`,
      },
    ];
    expect(kitImportsPane(ok)).toEqual([]);
  });

  it("holds for every source in the web app", () => {
    expect(kitImportsPane(sources())).toEqual([]);
  });
});
