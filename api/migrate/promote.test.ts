import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./discover";
import { extractWhatsNew, prNumbers } from "./promote";

const yml = readFileSync(join(repoRoot, ".github/workflows/promote.yml"), "utf8");

describe("promote.yml", () => {
  it("is a plain deploy of green main: no pause, smoke, status or verify step", () => {
    const live = yml
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect(live).not.toMatch(/smoke|verify|deploy-decision|api\/status|refs\/heads\/production/);
    expect(live).toContain("wrangler deploy --config wrangler.account2.toml");
  });
});

describe("What's new lines", () => {
  it("reads the English and Bengali lines of a PR body", () => {
    const body =
      "Refs x\n\n- What's new (en): Funds now sit under Portfolio.\n- What's new (bn): ফান্ড এখন পোর্টফোলিওর নিচে।\n";
    expect(extractWhatsNew(7, body)).toEqual({
      pr: 7,
      en: "Funds now sit under Portfolio.",
      bn: "ফান্ড এখন পোর্টফোলিওর নিচে।",
    });
  });
  it("skips a PR with only one language or none", () => {
    expect(extractWhatsNew(1, "What's new (en): only english")).toBeNull();
    expect(extractWhatsNew(1, "nothing")).toBeNull();
  });
  it("finds PR numbers in squash and merge-queue subjects", () => {
    expect(prNumbers(["Add pane (#12)", "fix (#13)", "no number", "Add pane (#12)"])).toEqual([
      12, 13,
    ]);
  });
});
