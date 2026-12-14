import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const SKIP = new Set(["node_modules", "generated", "dist", ".git", ".wrangler"]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(name) && name !== "index.ts" ? [p] : [];
  });
}

const contract = sources(join(repo, "contract/src"));
const consumers = ["contract", "money", "api", "web", "adapters", "tools"].flatMap((d) =>
  sources(join(repo, d)),
);
const text = new Map(consumers.map((p) => [p, readFileSync(p, "utf8")]));

describe("the contract's file layout", () => {
  it("has no file named after the superseded payload", () => {
    expect(contract.map((p) => relative(repo, p)).filter((p) => /payload/i.test(p))).toEqual([]);
  });
});

describe("the screen files' exports", () => {
  it("each has a consumer outside the file that declares it", () => {
    const unused: string[] = [];
    const screenFiles = contract.filter(
      (p) =>
        relative(join(repo, "contract/src"), p).startsWith("screens/") && !p.endsWith(".test.ts"),
    );
    for (const file of screenFiles) {
      const names = new Set(
        [
          ...readFileSync(file, "utf8").matchAll(
            /^export (?:const|function|type|interface|class) (\w+)/gm,
          ),
        ].map((m) => m[1] as string),
      );
      for (const name of names) {
        const word = new RegExp(`\\b${name}\\b`);
        const used = [...text].some(([p, t]) => p !== file && word.test(t));
        if (!used) unused.push(`${relative(repo, file)}: ${name}`);
      }
    }
    expect(unused).toEqual([]);
  });
});
