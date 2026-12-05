import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { repoRoot } from "../../migrate/discover";

it.each(["wrangler.toml", "wrangler.preview.toml", "wrangler.account2.toml"])(
  "%s binds the screen store KV namespace as SCREENS",
  (f) => {
    expect(readFileSync(`${repoRoot}/${f}`, "utf8")).toMatch(
      /\[\[kv_namespaces\]\]\s*\n(?:#[^\n]*\n)*binding = "SCREENS"/,
    );
  },
);
